import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import { extractGradleFailureSummary, GradleRunner } from '../android/gradleRunner';
import { getExtensionConfig } from '../core/config';
import { AndroidStudioState } from '../core/state';
import {
  evaluateConditionExpression,
  formatJniSignature,
  interpolateLogMessage,
  matchesHitCondition,
  parseAccessPath,
  parseLiteralForTag,
} from './debugEvaluator';
import {
  JdwpClient,
  JdwpEventItem,
  JdwpEventKind,
  JdwpFieldInfo,
  JdwpFrameInfo,
  JdwpStepDepth,
  JdwpStepSize,
  JdwpValue,
  JdwpVariableSlot,
} from './jdwpClient';

interface DapMessage {
  seq: number;
  type: 'request' | 'response' | 'event';
}

interface DapRequest extends DapMessage {
  type: 'request';
  command: string;
  arguments?: Record<string, unknown>;
}

interface BreakpointSpec {
  id: number;
  line: number;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
  hitCount: number;
}

type VarRefEntry =
  | {
      kind: 'locals';
      threadID: bigint;
      frame: JdwpFrameInfo;
      slots: JdwpVariableSlot[];
    }
  | {
      kind: 'statics';
      classID: bigint;
      fields: JdwpFieldInfo[];
    }
  | {
      kind: 'object';
      objectID: bigint;
      fieldOwners: Array<{ ownerClassID: bigint; field: JdwpFieldInfo }>;
    }
  | {
      kind: 'array';
      arrayID: bigint;
      signature: string;
    };

export class AndroidDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly state: AndroidStudioState) {}

  resolveDebugConfiguration(
    _folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): vscode.ProviderResult<vscode.DebugConfiguration> {
    if (!config.type && !config.request && !config.name) {
      config.type = 'android-kotlin';
      config.name = 'Debug Android App';
      config.request = 'launch';
    }
    const mod = this.state.getActiveModule();
    if (!config.module && mod) config.module = mod.name;
    if (!config.variant) config.variant = this.state.selectedVariant;
    if (!config.deviceId && this.state.selectedDeviceId) config.deviceId = this.state.selectedDeviceId;
    if (!config.jdwpPort) config.jdwpPort = getExtensionConfig().debugJdwpPort;
    return config;
  }
}

export class AndroidDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService,
    private readonly gradle: GradleRunner
  ) {}

  createDebugAdapterDescriptor(
    _session: vscode.DebugSession
  ): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
    return new vscode.DebugAdapterInlineImplementation(
      new AndroidJdwpDebugAdapter(this.state, this.adb, this.gradle)
    );
  }
}

class AndroidJdwpDebugAdapter implements vscode.DebugAdapter {
  private readonly onDidSendMessageEmitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.onDidSendMessageEmitter.event;

  private seq = 1;
  private jdwp?: JdwpClient;
  private forwardedPort?: number;
  private targetDeviceId?: string;
  private pendingBreakpoints = new Map<string, BreakpointSpec[]>();
  private breakpointRequestIds = new Map<string, number[]>();
  private requestIdToSpec = new Map<number, { filePath: string; spec: BreakpointSpec }>();
  private nextBreakpointId = 1;
  private exceptionFilters: string[] = [];
  private exceptionRequestIds: number[] = [];
  private lastExceptionByThread = new Map<
    number,
    { exceptionId: string; description: string; breakMode: 'always' | 'unhandled' }
  >();
  private threadIdMap = new Map<number, bigint>();
  private reverseThreadIdMap = new Map<bigint, number>();
  private nextDapThreadId = 1;
  private frameMap = new Map<number, { threadID: bigint; frame: JdwpFrameInfo }>();
  private nextDapFrameId = 1;
  private varRefMap = new Map<number, VarRefEntry>();
  private nextVarRefId = 1;
  private activeStepRequestId?: number;
  private classPrepareIds: number[] = [];

  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService,
    private readonly gradle: GradleRunner
  ) {}

  dispose(): void {
    void this.cleanup();
    this.onDidSendMessageEmitter.dispose();
  }

  handleMessage(message: vscode.DebugProtocolMessage): void {
    const req = message as unknown as DapRequest;
    if (req.type !== 'request') return;
    void this.dispatchRequest(req);
  }

  private clearRuntimeHandles(): void {
    this.frameMap.clear();
    this.varRefMap.clear();
  }

  private allocVarRef(entry: VarRefEntry): number {
    const id = this.nextVarRefId++;
    this.varRefMap.set(id, entry);
    return id;
  }

  private async dispatchRequest(req: DapRequest): Promise<void> {
    try {
      const args = req.arguments ?? {};
      switch (req.command) {
        case 'initialize':
          this.sendResponse(req, {
            supportsConfigurationDoneRequest: true,
            supportsConditionalBreakpoints: true,
            supportsHitConditionalBreakpoints: true,
            supportsLogPoints: true,
            supportsSetVariable: true,
            supportsEvaluateForHovers: true,
            supportsExceptionInfoRequest: true,
            exceptionBreakpointFilters: [
              { filter: 'uncaught', label: 'Uncaught Exceptions', default: false },
              { filter: 'caught', label: 'Caught Exceptions', default: false },
            ],
            supportsStepBack: false,
          });
          this.sendEvent('initialized');
          break;

        case 'launch':
          await this.handleLaunch(args);
          this.sendResponse(req, {});
          break;

        case 'attach':
          await this.handleAttach(args);
          this.sendResponse(req, {});
          break;

        case 'setBreakpoints':
          await this.handleSetBreakpoints(req, args);
          break;

        case 'setExceptionBreakpoints':
          await this.handleSetExceptionBreakpoints(req, args);
          break;

        case 'configurationDone':
          if (this.jdwp) {
            await this.jdwp.resume();
          }
          this.sendResponse(req, {});
          break;

        case 'threads':
          await this.handleThreads(req);
          break;

        case 'stackTrace':
          await this.handleStackTrace(req, args);
          break;

        case 'scopes':
          this.handleScopes(req, args);
          break;

        case 'variables':
          await this.handleVariables(req, args);
          break;

        case 'setVariable':
          await this.handleSetVariable(req, args);
          break;

        case 'evaluate':
          await this.handleEvaluate(req, args);
          break;

        case 'exceptionInfo': {
          const dapThreadId = Number(args.threadId ?? 1);
          const info = this.lastExceptionByThread.get(dapThreadId);
          this.sendResponse(req, {
            exceptionId: info?.exceptionId ?? 'Exception',
            description: info?.description ?? '',
            breakMode: info?.breakMode ?? 'unhandled',
          });
          break;
        }

        case 'continue':
          this.clearRuntimeHandles();
          await this.jdwp?.resume();
          this.sendResponse(req, { allThreadsContinued: true });
          break;

        case 'next':
          await this.handleStep(req, args, JdwpStepDepth.OVER);
          break;

        case 'stepIn':
          await this.handleStep(req, args, JdwpStepDepth.INTO);
          break;

        case 'stepOut':
          await this.handleStep(req, args, JdwpStepDepth.OUT);
          break;

        case 'pause':
          await this.jdwp?.suspend();
          this.sendResponse(req, {});
          this.sendEvent('stopped', { reason: 'pause', threadId: 1, allThreadsStopped: true });
          break;

        case 'disconnect':
          await this.cleanup();
          this.sendResponse(req, {});
          break;

        default:
          this.sendResponse(req, {});
          break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sendError(req, msg);
    }
  }

  private async resolveTargetDeviceId(
    explicitDeviceId: unknown,
    workspaceRoot?: string
  ): Promise<string> {
    if (typeof explicitDeviceId === 'string' && explicitDeviceId) {
      return explicitDeviceId;
    }
    if (this.state.selectedDeviceId) {
      return this.state.selectedDeviceId;
    }
    const devices = await this.adb.listDevices(workspaceRoot);
    const online = devices.find((d) => d.state === 'device');
    if (online) {
      this.state.setSelectedDeviceId(online.serial);
      return online.serial;
    }
    throw new Error('No connected Android device or running emulator found.');
  }

  private async handleLaunch(args: Record<string, unknown>): Promise<void> {
    const workspaceRoot = this.state.workspaceRoot;
    if (!workspaceRoot) throw new Error('No Android workspace open.');

    const mod =
      this.state.project?.modules.find((m) => m.name === args.module) ?? this.state.getActiveModule();
    if (!mod) throw new Error('No Android module found.');

    const variant = (args.variant as string) || this.state.selectedVariant || 'debug';
    const deviceId = await this.resolveTargetDeviceId(args.deviceId, workspaceRoot);

    this.targetDeviceId = deviceId;
    const pkg = (args.packageName as string) || mod.applicationId || mod.namespace;
    if (!pkg) throw new Error('Could not determine applicationId for module.');

    const skipBuild = Boolean(args.skipBuild);
    if (!skipBuild) {
      this.logConsole(`Building & installing ${mod.gradlePath} (${variant})...\n`);
      const res = await this.gradle.installVariant(workspaceRoot, mod.gradlePath, variant, deviceId);
      if (!res.success) {
        this.gradle.showOutput();
        const reason = extractGradleFailureSummary(res.output);
        throw new Error(`Gradle install failed: ${reason}`);
      }
    }

    const activity = (args.activity as string) || mod.manifest?.launcherActivity;
    this.logConsole(`Launching ${pkg} on ${deviceId} with wait-for-debugger (-D)...\n`);
    await this.adb.launchActivity(deviceId, pkg, activity, true, workspaceRoot);

    const pid = await this.waitForPid(deviceId, pkg, workspaceRoot);
    const port = Number(args.jdwpPort ?? getExtensionConfig().debugJdwpPort);
    await this.connectJdwp(deviceId, port, pid, workspaceRoot);
  }

  private async handleAttach(args: Record<string, unknown>): Promise<void> {
    const workspaceRoot = this.state.workspaceRoot;
    const deviceId = await this.resolveTargetDeviceId(args.deviceId, workspaceRoot);
    this.targetDeviceId = deviceId;

    let pid = typeof args.processId === 'number' ? args.processId : undefined;
    if (!pid && typeof args.packageName === 'string' && args.packageName) {
      pid = await this.adb.getPid(deviceId, args.packageName, workspaceRoot);
    }
    if (!pid) {
      const procs = await this.adb.listProcesses(deviceId, workspaceRoot);
      const modPkg = this.state.getActiveModule()?.applicationId;
      const picked = await vscode.window.showQuickPick(
        procs
          .sort((a, b) => (a.name === modPkg ? -1 : b.name === modPkg ? 1 : a.name.localeCompare(b.name)))
          .map((p) => ({ label: p.name, description: `PID ${p.pid}`, pid: p.pid })),
        { placeHolder: 'Select Android process to attach debugger' }
      );
      if (!picked) throw new Error('Attach cancelled.');
      pid = picked.pid;
    }

    const port = Number(args.jdwpPort ?? getExtensionConfig().debugJdwpPort);
    await this.connectJdwp(deviceId, port, pid, workspaceRoot);
  }

  private async waitForPid(deviceId: string, pkg: string, workspaceRoot?: string): Promise<number> {
    for (let i = 0; i < 20; i++) {
      const pid = await this.adb.getPid(deviceId, pkg, workspaceRoot);
      if (pid) return pid;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`Timed out waiting for process ${pkg} to start on ${deviceId}`);
  }

  private async connectJdwp(
    deviceId: string,
    port: number,
    pid: number,
    workspaceRoot?: string
  ): Promise<void> {
    await this.adb.forwardJdwp(deviceId, port, pid, workspaceRoot);
    this.forwardedPort = port;

    const client = new JdwpClient();
    await client.connect('127.0.0.1', port);
    this.jdwp = client;
    this.logConsole(`Connected JDWP debugger to PID ${pid} on tcp:${port}\n`);

    client.on('events', (payload: { events: JdwpEventItem[] }) => {
      void this.handleJdwpEvents(payload.events);
    });
    client.on('close', () => {
      this.sendEvent('terminated');
    });

    for (const [filePath, specs] of this.pendingBreakpoints.entries()) {
      const verified = await this.applyFileBreakpoints(filePath, specs);
      for (let i = 0; i < specs.length; i++) {
        this.sendEvent('breakpoint', {
          reason: 'changed',
          breakpoint: { id: specs[i].id, verified: verified[i] ?? false, line: specs[i].line },
        });
      }
    }

    await this.applyExceptionFilters();
  }

  private async handleJdwpEvents(events: JdwpEventItem[]): Promise<void> {
    for (const ev of events) {
      if (ev.eventKind === JdwpEventKind.BREAKPOINT) {
        const entry = this.requestIdToSpec.get(ev.requestID);
        if (entry && ev.threadID) {
          entry.spec.hitCount++;

          if (
            entry.spec.hitCondition &&
            !matchesHitCondition(entry.spec.hitCount, entry.spec.hitCondition)
          ) {
            this.clearRuntimeHandles();
            await this.jdwp?.resume();
            continue;
          }

          if (entry.spec.condition) {
            const topFrames = await this.jdwp?.threadFrames(ev.threadID, 0, 1);
            let passed = true;
            try {
              passed = await evaluateConditionExpression(entry.spec.condition, async (p) =>
                this.resolveExpressionRawValue(ev.threadID!, topFrames?.[0], p)
              );
            } catch (err) {
              this.logConsole(
                `[Breakpoint condition error at ${path.basename(entry.filePath)}:${entry.spec.line}] ${
                  err instanceof Error ? err.message : String(err)
                }\n`
              );
            }
            if (!passed) {
              this.clearRuntimeHandles();
              await this.jdwp?.resume();
              continue;
            }
          }

          if (entry.spec.logMessage) {
            const topFrames = await this.jdwp?.threadFrames(ev.threadID, 0, 1);
            const rendered = await interpolateLogMessage(entry.spec.logMessage, async (expr) => {
              const evalRes = await this.evaluateExpressionDap(ev.threadID!, topFrames?.[0], expr);
              return evalRes.result;
            });
            this.logConsole(
              `[Logpoint ${path.basename(entry.filePath)}:${entry.spec.line}] ${rendered}\n`
            );
            this.clearRuntimeHandles();
            await this.jdwp?.resume();
            continue;
          }
        }

        const dapThreadId = ev.threadID ? this.getOrCreateDapThreadId(ev.threadID) : 1;
        this.sendEvent('stopped', {
          reason: 'breakpoint',
          threadId: dapThreadId,
          allThreadsStopped: true,
        });
      } else if (ev.eventKind === JdwpEventKind.SINGLE_STEP) {
        if (this.activeStepRequestId !== undefined) {
          try {
            await this.jdwp?.clearEventRequest(JdwpEventKind.SINGLE_STEP, this.activeStepRequestId);
          } catch {
            // Ignore
          }
          this.activeStepRequestId = undefined;
        }
        const dapThreadId = ev.threadID ? this.getOrCreateDapThreadId(ev.threadID) : 1;
        this.sendEvent('stopped', {
          reason: 'step',
          threadId: dapThreadId,
          allThreadsStopped: true,
        });
      } else if (ev.eventKind === JdwpEventKind.EXCEPTION) {
        const dapThreadId = ev.threadID ? this.getOrCreateDapThreadId(ev.threadID) : 1;
        let exceptionId = 'Exception';
        let description = '';
        const objId =
          ev.exception && typeof ev.exception.value === 'bigint' ? ev.exception.value : undefined;
        if (objId && this.jdwp) {
          const objType = await this.jdwp.objectReferenceType(objId);
          const sig = objType ? await this.jdwp.signature(objType.typeID) : undefined;
          if (sig) exceptionId = formatJniSignature(sig);
          if (objType) {
            description = (await this.readThrowableMessage(objId, objType.typeID)) ?? '';
          }
        }
        const isCaught = Boolean(ev.catchLocation && ev.catchLocation.classID !== 0n);
        this.lastExceptionByThread.set(dapThreadId, {
          exceptionId,
          description,
          breakMode: isCaught ? 'always' : 'unhandled',
        });
        this.logConsole(
          `[Exception${isCaught ? ' (caught)' : ' (uncaught)'}] ${exceptionId}${
            description ? `: ${description}` : ''
          }\n`
        );
        this.sendEvent('stopped', {
          reason: 'exception',
          text: exceptionId,
          description,
          threadId: dapThreadId,
          allThreadsStopped: true,
        });
      } else if (ev.eventKind === JdwpEventKind.CLASS_PREPARE && ev.typeID) {
        for (const [filePath, specs] of this.pendingBreakpoints.entries()) {
          const sigPrefix = this.extractPackageSlashPrefix(filePath);
          if (!ev.signature || !sigPrefix || ev.signature.startsWith(`L${sigPrefix}`)) {
            const verified = await this.applyFileBreakpoints(filePath, specs);
            for (let i = 0; i < specs.length; i++) {
              if (verified[i]) {
                this.sendEvent('breakpoint', {
                  reason: 'changed',
                  breakpoint: { id: specs[i].id, verified: true, line: specs[i].line },
                });
              }
            }
          }
        }
      } else if (ev.eventKind === JdwpEventKind.VM_DEATH) {
        this.sendEvent('terminated');
      }
    }
  }

  private async readThrowableMessage(objectID: bigint, classID: bigint): Promise<string | undefined> {
    if (!this.jdwp) return undefined;
    const allFields = await this.collectClassFields(classID);
    const msgEntry = allFields.find((f) => f.field.name === 'detailMessage');
    if (!msgEntry) return undefined;
    try {
      const vals = await this.jdwp.objectGetValues(objectID, [msgEntry.field.fieldID]);
      const val = vals[0];
      if (val && typeof val.value === 'bigint') {
        return this.jdwp.stringValue(val.value);
      }
    } catch {
      // Ignore field read failure
    }
    return undefined;
  }

  private async handleSetExceptionBreakpoints(
    req: DapRequest,
    args: Record<string, unknown>
  ): Promise<void> {
    this.exceptionFilters = ((args.filters as string[] | undefined) ?? []).filter(Boolean);
    await this.applyExceptionFilters();
    this.sendResponse(req, {
      breakpoints: this.exceptionFilters.map(() => ({ verified: Boolean(this.jdwp) })),
    });
  }

  private async applyExceptionFilters(): Promise<void> {
    const jdwp = this.jdwp;
    if (!jdwp) return;
    for (const id of this.exceptionRequestIds) {
      try {
        await jdwp.clearEventRequest(JdwpEventKind.EXCEPTION, id);
      } catch {
        // Ignore
      }
    }
    this.exceptionRequestIds = [];

    const caught = this.exceptionFilters.includes('caught');
    const uncaught = this.exceptionFilters.includes('uncaught');
    if (!caught && !uncaught) return;

    try {
      const id = await jdwp.setExceptionRequest(caught, uncaught);
      this.exceptionRequestIds.push(id);
    } catch {
      // Ignore if VM rejects request
    }
  }

  private async handleSetBreakpoints(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const source = args.source as { path?: string } | undefined;
    const rawBps =
      (args.breakpoints as
        | Array<{
            line: number;
            condition?: string;
            hitCondition?: string;
            logMessage?: string;
          }>
        | undefined) ?? [];
    const filePath = source?.path;
    if (!filePath) {
      this.sendResponse(req, { breakpoints: [] });
      return;
    }

    const specs: BreakpointSpec[] = rawBps.map((b) => ({
      id: this.nextBreakpointId++,
      line: b.line,
      condition: b.condition?.trim() || undefined,
      hitCondition: b.hitCondition?.trim() || undefined,
      logMessage: b.logMessage || undefined,
      hitCount: 0,
    }));
    this.pendingBreakpoints.set(filePath, specs);

    const verified = await this.applyFileBreakpoints(filePath, specs);
    this.sendResponse(req, {
      breakpoints: specs.map((spec, i) => ({
        id: spec.id,
        verified: verified[i] ?? false,
        line: spec.line,
      })),
    });
  }

  private async applyFileBreakpoints(filePath: string, specs: BreakpointSpec[]): Promise<boolean[]> {
    const jdwp = this.jdwp;
    if (!jdwp) return specs.map(() => false);

    const oldIds = this.breakpointRequestIds.get(filePath) ?? [];
    for (const id of oldIds) {
      this.requestIdToSpec.delete(id);
      try {
        await jdwp.clearEventRequest(JdwpEventKind.BREAKPOINT, id);
      } catch {
        // Ignore
      }
    }
    this.breakpointRequestIds.set(filePath, []);

    const signatures = this.guessJvmSignatures(filePath);
    const verified = specs.map(() => false);
    const createdIds: number[] = [];

    const matchedClasses: Array<{ refTypeTag: number; typeID: bigint }> = [];
    const seenTypeIds = new Set<bigint>();
    const addClass = (cls: { refTypeTag: number; typeID: bigint }) => {
      if (!seenTypeIds.has(cls.typeID)) {
        seenTypeIds.add(cls.typeID);
        matchedClasses.push(cls);
      }
    };

    for (const sig of signatures) {
      const classes = await jdwp.classesBySignature(sig);
      for (const cls of classes) addClass(cls);
    }

    // Also resolve Kotlin lambdas / inner classes / ComposableSingletons loaded in the VM
    const pkgSlash = this.extractPackageSlashPrefix(filePath);
    const base = path.basename(filePath, path.extname(filePath));
    const allLoaded = await jdwp.allClasses();
    const classPrefixes = signatures.map((s) => s.slice(0, -1));
    if (pkgSlash) {
      classPrefixes.push(`L${pkgSlash}ComposableSingletons$${base}`);
    }
    for (const loaded of allLoaded) {
      if (
        classPrefixes.some(
          (pref) => loaded.signature === `${pref};` || loaded.signature.startsWith(`${pref}$`)
        )
      ) {
        addClass({ refTypeTag: loaded.refTypeTag, typeID: loaded.typeID });
      }
    }

    for (const cls of matchedClasses) {
      const methods = await jdwp.methods(cls.typeID);
      for (const m of methods) {
        const table = await jdwp.lineTable(cls.typeID, m.methodID);
        for (let idx = 0; idx < specs.length; idx++) {
          const spec = specs[idx];
          const entry = table.find((e) => e.lineNumber === spec.line);
          if (entry) {
            try {
              const bpId = await jdwp.setBreakpoint({
                typeTag: cls.refTypeTag,
                classID: cls.typeID,
                methodID: m.methodID,
                index: entry.lineCodeIndex,
              });
              createdIds.push(bpId);
              this.requestIdToSpec.set(bpId, { filePath, spec });
              verified[idx] = true;
            } catch {
              // Ignore
            }
          }
        }
      }
    }

    // Register ClassPrepare wildcard patterns when some lines aren't loaded yet
    if (verified.some((v) => !v)) {
      const pkgDot = pkgSlash.replace(/\//g, '.');
      const patterns = Array.from(
        new Set([
          ...signatures.map((s) => `${s.slice(1, -1).replace(/\//g, '.')}*`),
          ...(pkgDot ? [`${pkgDot}ComposableSingletons$${base}*`] : []),
        ])
      );
      for (const pattern of patterns) {
        try {
          const cpId = await jdwp.setClassPrepare(pattern);
          this.classPrepareIds.push(cpId);
        } catch {
          // Ignore
        }
      }
    }

    this.breakpointRequestIds.set(filePath, createdIds);
    return verified;
  }

  private extractPackageSlashPrefix(filePath: string): string {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const m = content.match(/^\s*package\s+([a-zA-Z0-9_.]+)/m);
      if (m) return m[1].replace(/\./g, '/') + '/';
    } catch {
      // Ignore
    }
    return '';
  }

  private guessJvmSignatures(filePath: string): string[] {
    const base = path.basename(filePath, path.extname(filePath));
    let pkg = '';
    const declNames = new Set<string>([base, `${base}Kt`]);
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const pkgMatch = content.match(/^\s*package\s+([a-zA-Z0-9_.]+)/m);
      if (pkgMatch) pkg = pkgMatch[1].replace(/\./g, '/') + '/';

      const declRegex =
        /^\s*(?:(?:public|internal|private|open|abstract|sealed|data|enum|value)\s+)*(?:class|object|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
      let m: RegExpExecArray | null;
      while ((m = declRegex.exec(content)) !== null) {
        declNames.add(m[1]);
      }
    } catch {
      // Ignore
    }
    return Array.from(declNames).map((name) => `L${pkg}${name};`);
  }

  private async handleThreads(req: DapRequest): Promise<void> {
    if (!this.jdwp) {
      this.sendResponse(req, { threads: [{ id: 1, name: 'main' }] });
      return;
    }
    const threadIds = await this.jdwp.allThreads();
    const threads = await Promise.all(
      threadIds.slice(0, 40).map(async (tid) => {
        const dapId = this.getOrCreateDapThreadId(tid);
        const name = await this.jdwp!.threadName(tid);
        return { id: dapId, name: name || `Thread-${dapId}` };
      })
    );
    this.sendResponse(req, { threads });
  }

  private async handleStackTrace(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const dapThreadId = Number(args.threadId ?? 1);
    const tid = this.threadIdMap.get(dapThreadId);
    if (!this.jdwp || !tid) {
      this.sendResponse(req, { stackFrames: [], totalFrames: 0 });
      return;
    }

    const frames = await this.jdwp.threadFrames(tid, 0, 30);
    const stackFrames = await Promise.all(
      frames.map(async (f) => {
        const frameId = this.nextDapFrameId++;
        this.frameMap.set(frameId, { threadID: tid, frame: f });

        const sig = await this.jdwp!.signature(f.location.classID);
        const sourceFile = await this.jdwp!.sourceFile(f.location.classID);
        const methods = await this.jdwp!.methods(f.location.classID);
        const method = methods.find((m) => m.methodID === f.location.methodID);
        const table = await this.jdwp!.lineTable(f.location.classID, f.location.methodID);

        let line = 1;
        for (const entry of table) {
          if (entry.lineCodeIndex <= f.location.index) {
            line = entry.lineNumber;
          }
        }

        const resolvedPath = await this.resolveSourcePath(sig, sourceFile);
        const classLabel = sig ? `${formatJniSignature(sig)}.` : '';
        return {
          id: frameId,
          name: `${classLabel}${method?.name ?? '<method>'}()`,
          source: resolvedPath ? { name: path.basename(resolvedPath), path: resolvedPath } : undefined,
          line,
          column: 1,
        };
      })
    );

    this.sendResponse(req, { stackFrames, totalFrames: stackFrames.length });
  }

  private async resolveSourcePath(sig?: string, sourceFile?: string): Promise<string | undefined> {
    if (!sourceFile) return undefined;
    const matches = await vscode.workspace.findFiles(`**/${sourceFile}`, '**/build/**', 5);
    if (matches.length === 0) return undefined;
    if (sig && matches.length > 1) {
      const pkgDir = sig.slice(1, -1).split('/').slice(0, -1).join(path.sep);
      const exact = matches.find((m) => m.fsPath.includes(pkgDir));
      if (exact) return exact.fsPath;
    }
    return matches[0].fsPath;
  }

  private handleScopes(req: DapRequest, args: Record<string, unknown>): void {
    const frameId = Number(args.frameId ?? 0);
    const frameEntry = this.frameMap.get(frameId);
    if (!frameEntry) {
      this.sendResponse(req, { scopes: [] });
      return;
    }

    const localsRef = this.allocVarRef({
      kind: 'locals',
      threadID: frameEntry.threadID,
      frame: frameEntry.frame,
      slots: [],
    });
    const staticsRef = this.allocVarRef({
      kind: 'statics',
      classID: frameEntry.frame.location.classID,
      fields: [],
    });

    this.sendResponse(req, {
      scopes: [
        { name: 'Locals', variablesReference: localsRef, expensive: false },
        { name: 'Statics', variablesReference: staticsRef, expensive: true },
      ],
    });
  }

  private async getActiveLocalSlots(frame: JdwpFrameInfo): Promise<JdwpVariableSlot[]> {
    if (!this.jdwp) return [];
    const vars = await this.jdwp.variableTable(
      frame.location.classID,
      frame.location.methodID
    );
    const pc = frame.location.index;
    const clean = vars.filter((v) => !v.name.startsWith('$') && v.signature.length > 0);
    const inScope = clean.filter(
      (v) => pc >= v.codeIndex && pc <= v.codeIndex + BigInt(Math.max(0, v.length))
    );
    const chosen = inScope.length > 0 ? inScope : clean;

    // Deduplicate by variable name keeping the most specific slot
    const byName = new Map<string, JdwpVariableSlot>();
    for (const v of chosen) {
      byName.set(v.name, v);
    }
    return Array.from(byName.values()).slice(0, 50);
  }

  private async collectClassFields(
    classID: bigint
  ): Promise<Array<{ ownerClassID: bigint; field: JdwpFieldInfo }>> {
    if (!this.jdwp) return [];
    const out: Array<{ ownerClassID: bigint; field: JdwpFieldInfo }> = [];
    const seenNames = new Set<string>();
    let current = classID;
    for (let depth = 0; depth < 8 && current !== 0n; depth++) {
      const sig = await this.jdwp.signature(current);
      if (sig === 'Ljava/lang/Object;') break;
      const fields = await this.jdwp.fields(current);
      for (const f of fields) {
        if (f.name.startsWith('$')) continue;
        if (!seenNames.has(f.name)) {
          seenNames.add(f.name);
          out.push({ ownerClassID: current, field: f });
        }
      }
      current = await this.jdwp.superclass(current);
    }
    return out;
  }

  private async formatJdwpValue(
    val: JdwpValue | undefined,
    declaredSignature: string
  ): Promise<{ value: string; type: string; variablesReference: number }> {
    const type = formatJniSignature(declaredSignature);
    if (!val || val.value === null) {
      return { value: 'null', type, variablesReference: 0 };
    }

    if (val.tag === 67) {
      // 'C' char
      const code = Number(val.value);
      return { value: `'${String.fromCharCode(code)}' (${code})`, type, variablesReference: 0 };
    }

    if (typeof val.value === 'bigint') {
      if (val.tag === 74) {
        // 'J' primitive long (not an object ID!)
        return { value: String(val.value), type, variablesReference: 0 };
      }
      if (!this.jdwp) {
        return { value: `Object@${val.value}`, type, variablesReference: 0 };
      }

      if (declaredSignature === 'Ljava/lang/String;' || val.tag === 115) {
        const str = await this.jdwp.stringValue(val.value);
        return {
          value: str !== undefined ? `"${str}"` : `String@${val.value}`,
          type: 'String',
          variablesReference: 0,
        };
      }

      const objType = await this.jdwp.objectReferenceType(val.value);
      const runtimeSig = objType ? await this.jdwp.signature(objType.typeID) : undefined;
      const effectiveSig = runtimeSig || declaredSignature;
      const effectiveType = formatJniSignature(effectiveSig);

      if (val.tag === 91 || effectiveSig.startsWith('[')) {
        const len = await this.jdwp.arrayLength(val.value);
        const ref =
          len > 0 ? this.allocVarRef({ kind: 'array', arrayID: val.value, signature: effectiveSig }) : 0;
        return {
          value: `${effectiveType}[${len}]`,
          type: effectiveType,
          variablesReference: ref,
        };
      }

      const ref = this.allocVarRef({
        kind: 'object',
        objectID: val.value,
        fieldOwners: [],
      });
      return {
        value: `${effectiveType}@${val.value}`,
        type: effectiveType,
        variablesReference: ref,
      };
    }

    return { value: String(val.value), type, variablesReference: 0 };
  }

  private async handleVariables(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const varRef = Number(args.variablesReference ?? 0);
    const entry = this.varRefMap.get(varRef);
    if (!this.jdwp || !entry) {
      this.sendResponse(req, { variables: [] });
      return;
    }

    if (entry.kind === 'locals') {
      const dapVars: Array<Record<string, unknown>> = [];

      const thisVal = await this.jdwp.frameThisObject(entry.threadID, entry.frame.frameID);
      if (thisVal && thisVal.value !== null && typeof thisVal.value === 'bigint') {
        const classSig = (await this.jdwp.signature(entry.frame.location.classID)) ?? 'Ljava/lang/Object;';
        const formattedThis = await this.formatJdwpValue(thisVal, classSig);
        dapVars.push({
          name: 'this',
          value: formattedThis.value,
          type: formattedThis.type,
          variablesReference: formattedThis.variablesReference,
          evaluateName: 'this',
        });
      }

      const activeVars = await this.getActiveLocalSlots(entry.frame);
      entry.slots = activeVars;
      if (activeVars.length > 0) {
        const values = await this.jdwp.frameGetValues(
          entry.threadID,
          entry.frame.frameID,
          activeVars.map((v) => ({ slot: v.slot, sigbyte: v.signature.charCodeAt(0) }))
        );
        const formattedList = await Promise.all(
          activeVars.map(async (v, i) => {
            const formatted = await this.formatJdwpValue(values[i], v.signature);
            return {
              name: v.name,
              value: formatted.value,
              type: formatted.type,
              variablesReference: formatted.variablesReference,
              evaluateName: v.name,
            };
          })
        );
        dapVars.push(...formattedList);
      }

      this.sendResponse(req, { variables: dapVars });
      return;
    }

    if (entry.kind === 'statics') {
      const allFields = await this.collectClassFields(entry.classID);
      const staticFields = allFields
        .filter((f) => (f.field.modBits & 0x0008) !== 0)
        .map((f) => f.field)
        .slice(0, 50);
      entry.fields = staticFields;
      if (staticFields.length === 0) {
        this.sendResponse(req, { variables: [] });
        return;
      }
      const values = await this.jdwp.referenceTypeGetValues(
        entry.classID,
        staticFields.map((f) => f.fieldID)
      );
      const dapVars = await Promise.all(
        staticFields.map(async (f, i) => {
          const formatted = await this.formatJdwpValue(values[i], f.signature);
          return {
            name: f.name,
            value: formatted.value,
            type: formatted.type,
            variablesReference: formatted.variablesReference,
          };
        })
      );
      this.sendResponse(req, { variables: dapVars });
      return;
    }

    if (entry.kind === 'object') {
      const objType = await this.jdwp.objectReferenceType(entry.objectID);
      if (!objType) {
        this.sendResponse(req, { variables: [] });
        return;
      }
      const allFields = await this.collectClassFields(objType.typeID);
      const instanceFields = allFields.filter((f) => (f.field.modBits & 0x0008) === 0).slice(0, 60);
      entry.fieldOwners = instanceFields;
      if (instanceFields.length === 0) {
        this.sendResponse(req, { variables: [] });
        return;
      }
      const values = await this.jdwp.objectGetValues(
        entry.objectID,
        instanceFields.map((f) => f.field.fieldID)
      );
      const dapVars = await Promise.all(
        instanceFields.map(async (item, i) => {
          const formatted = await this.formatJdwpValue(values[i], item.field.signature);
          return {
            name: item.field.name,
            value: formatted.value,
            type: formatted.type,
            variablesReference: formatted.variablesReference,
          };
        })
      );
      this.sendResponse(req, { variables: dapVars });
      return;
    }

    if (entry.kind === 'array') {
      const total = await this.jdwp.arrayLength(entry.arrayID);
      const sliceLen = Math.min(total, 100);
      if (sliceLen <= 0) {
        this.sendResponse(req, { variables: [] });
        return;
      }
      const elemSig = entry.signature.startsWith('[') ? entry.signature.slice(1) : 'Ljava/lang/Object;';
      const values = await this.jdwp.arrayGetValues(entry.arrayID, 0, sliceLen);
      const dapVars = await Promise.all(
        values.map(async (v, i) => {
          const formatted = await this.formatJdwpValue(v, elemSig);
          return {
            name: `[${i}]`,
            value: formatted.value,
            type: formatted.type,
            variablesReference: formatted.variablesReference,
          };
        })
      );
      this.sendResponse(req, { variables: dapVars });
    }
  }

  private async handleSetVariable(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    if (!this.jdwp) throw new Error('Debugger not connected.');
    const varRef = Number(args.variablesReference ?? 0);
    const name = String(args.name ?? '');
    const rawValue = String(args.value ?? '');
    const entry = this.varRefMap.get(varRef);
    if (!entry) throw new Error('Variable scope is no longer available.');

    if (entry.kind === 'locals') {
      const slot = entry.slots.find((s) => s.name === name);
      if (!slot) throw new Error(`Local variable '${name}' cannot be modified.`);
      const tag = slot.signature.charCodeAt(0);
      const parsed = parseLiteralForTag(rawValue, tag);
      if (!parsed.ok) throw new Error(parsed.error);

      let jdwpVal: JdwpValue;
      if (typeof parsed.value === 'string') {
        const strId = await this.jdwp.createString(parsed.value);
        jdwpVal = { tag: 76, value: strId };
      } else {
        jdwpVal = { tag, value: parsed.value };
      }

      await this.jdwp.frameSetValues(entry.threadID, entry.frame.frameID, [
        { slot: slot.slot, value: jdwpVal },
      ]);
      const formatted = await this.formatJdwpValue(jdwpVal, slot.signature);
      this.sendResponse(req, {
        value: formatted.value,
        type: formatted.type,
        variablesReference: formatted.variablesReference,
      });
      return;
    }

    if (entry.kind === 'object') {
      const target = entry.fieldOwners.find((f) => f.field.name === name);
      if (!target) throw new Error(`Field '${name}' cannot be modified.`);
      const tag = target.field.signature.charCodeAt(0);
      const parsed = parseLiteralForTag(rawValue, tag);
      if (!parsed.ok) throw new Error(parsed.error);

      let jdwpVal: JdwpValue;
      if (typeof parsed.value === 'string') {
        const strId = await this.jdwp.createString(parsed.value);
        jdwpVal = { tag: 76, value: strId };
      } else {
        jdwpVal = { tag, value: parsed.value };
      }

      await this.jdwp.objectSetValues(entry.objectID, [
        { fieldID: target.field.fieldID, value: jdwpVal },
      ]);
      const formatted = await this.formatJdwpValue(jdwpVal, target.field.signature);
      this.sendResponse(req, {
        value: formatted.value,
        type: formatted.type,
        variablesReference: formatted.variablesReference,
      });
      return;
    }

    throw new Error('Cannot modify variables in this scope.');
  }

  private async resolveAccessChain(
    threadID: bigint,
    frame: JdwpFrameInfo,
    expr: string
  ): Promise<{ value: JdwpValue; signature: string } | undefined> {
    if (!this.jdwp) return undefined;
    const segments = parseAccessPath(expr);
    if (!segments || segments.length === 0) return undefined;

    const first = segments[0];
    if (first.kind !== 'ident') return undefined;

    let current: { value: JdwpValue; signature: string } | undefined;
    if (first.name === 'this') {
      const thisVal = await this.jdwp.frameThisObject(threadID, frame.frameID);
      if (thisVal) {
        const sig = (await this.jdwp.signature(frame.location.classID)) ?? 'Ljava/lang/Object;';
        current = { value: thisVal, signature: sig };
      }
    } else {
      const locals = await this.getActiveLocalSlots(frame);
      const localMatch = locals.find((v) => v.name === first.name);
      if (localMatch) {
        const vals = await this.jdwp.frameGetValues(threadID, frame.frameID, [
          { slot: localMatch.slot, sigbyte: localMatch.signature.charCodeAt(0) },
        ]);
        if (vals[0]) current = { value: vals[0], signature: localMatch.signature };
      }

      if (!current) {
        const thisVal = await this.jdwp.frameThisObject(threadID, frame.frameID);
        if (thisVal && typeof thisVal.value === 'bigint') {
          const objType = await this.jdwp.objectReferenceType(thisVal.value);
          const fields = objType ? await this.collectClassFields(objType.typeID) : [];
          const fld = fields.find(
            (f) => f.field.name === first.name && (f.field.modBits & 0x0008) === 0
          );
          if (fld) {
            const vals = await this.jdwp.objectGetValues(thisVal.value, [fld.field.fieldID]);
            if (vals[0]) current = { value: vals[0], signature: fld.field.signature };
          }
        }
      }

      if (!current) {
        const classFields = await this.collectClassFields(frame.location.classID);
        const staticFld = classFields.find(
          (f) => f.field.name === first.name && (f.field.modBits & 0x0008) !== 0
        );
        if (staticFld) {
          const vals = await this.jdwp.referenceTypeGetValues(staticFld.ownerClassID, [
            staticFld.field.fieldID,
          ]);
          if (vals[0]) current = { value: vals[0], signature: staticFld.field.signature };
        }
      }
    }

    for (let i = 1; i < segments.length && current; i++) {
      const seg = segments[i];
      if (current.value.value === null || typeof current.value.value !== 'bigint') {
        return undefined;
      }

      if (seg.kind === 'index') {
        const len = await this.jdwp.arrayLength(current.value.value);
        if (seg.index < 0 || seg.index >= len) return undefined;
        const elemVals = await this.jdwp.arrayGetValues(current.value.value, seg.index, 1);
        if (!elemVals[0]) return undefined;
        const elemSig = current.signature.startsWith('[')
          ? current.signature.slice(1)
          : 'Ljava/lang/Object;';
        current = { value: elemVals[0], signature: elemSig };
      } else {
        const objType = await this.jdwp.objectReferenceType(current.value.value);
        if (!objType) return undefined;
        const fields = await this.collectClassFields(objType.typeID);
        const fld = fields.find((f) => f.field.name === seg.name);
        if (!fld) return undefined;
        const vals =
          (fld.field.modBits & 0x0008) !== 0
            ? await this.jdwp.referenceTypeGetValues(fld.ownerClassID, [fld.field.fieldID])
            : await this.jdwp.objectGetValues(current.value.value, [fld.field.fieldID]);
        if (!vals[0]) return undefined;
        current = { value: vals[0], signature: fld.field.signature };
      }
    }

    return current;
  }

  private async resolveExpressionRawValue(
    threadID: bigint,
    frame: JdwpFrameInfo | undefined,
    expr: string
  ): Promise<unknown> {
    if (!this.jdwp || !frame) return undefined;
    const resolved = await this.resolveAccessChain(threadID, frame, expr);
    if (!resolved) return undefined;
    if (
      resolved.value.value !== null &&
      typeof resolved.value.value === 'bigint' &&
      (resolved.signature === 'Ljava/lang/String;' || resolved.value.tag === 115)
    ) {
      return this.jdwp.stringValue(resolved.value.value);
    }
    return resolved.value.value;
  }

  private async evaluateExpressionDap(
    threadID: bigint,
    frame: JdwpFrameInfo | undefined,
    expr: string
  ): Promise<{ result: string; type?: string; variablesReference: number }> {
    if (!this.jdwp || !frame) {
      return { result: '<no active frame>', variablesReference: 0 };
    }
    const resolved = await this.resolveAccessChain(threadID, frame, expr);
    if (!resolved) {
      return { result: `<cannot evaluate "${expr}">`, variablesReference: 0 };
    }
    const formatted = await this.formatJdwpValue(resolved.value, resolved.signature);
    return {
      result: formatted.value,
      type: formatted.type,
      variablesReference: formatted.variablesReference,
    };
  }

  private async handleEvaluate(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const expr = String(args.expression ?? '').trim();
    const frameId = typeof args.frameId === 'number' ? args.frameId : undefined;
    const frameEntry = frameId !== undefined ? this.frameMap.get(frameId) : undefined;
    if (!this.jdwp || !frameEntry) {
      this.sendError(req, `Cannot evaluate "${expr}"`);
      return;
    }

    const resolved = await this.resolveAccessChain(frameEntry.threadID, frameEntry.frame, expr);
    if (!resolved) {
      this.sendError(req, `Symbol not found: ${expr}`);
      return;
    }

    const formatted = await this.formatJdwpValue(resolved.value, resolved.signature);
    this.sendResponse(req, {
      result: formatted.value,
      type: formatted.type,
      variablesReference: formatted.variablesReference,
    });
  }

  private async handleStep(req: DapRequest, args: Record<string, unknown>, depth: number): Promise<void> {
    const dapThreadId = Number(args.threadId ?? 1);
    const tid = this.threadIdMap.get(dapThreadId);
    this.clearRuntimeHandles();
    if (this.jdwp && tid) {
      this.activeStepRequestId = await this.jdwp.setStepRequest(tid, JdwpStepSize.LINE, depth);
      await this.jdwp.resume();
    }
    this.sendResponse(req, {});
  }

  private getOrCreateDapThreadId(tid: bigint): number {
    const existing = this.reverseThreadIdMap.get(tid);
    if (existing !== undefined) return existing;
    const id = this.nextDapThreadId++;
    this.reverseThreadIdMap.set(tid, id);
    this.threadIdMap.set(id, tid);
    return id;
  }

  private async cleanup(): Promise<void> {
    this.clearRuntimeHandles();
    this.lastExceptionByThread.clear();
    this.jdwp?.dispose();
    this.jdwp = undefined;
    if (this.targetDeviceId && this.forwardedPort !== undefined) {
      try {
        await this.adb.removeForward(this.targetDeviceId, this.forwardedPort, this.state.workspaceRoot);
      } catch {
        // Ignore cleanup errors
      }
      this.forwardedPort = undefined;
    }
  }

  private logConsole(output: string): void {
    this.sendEvent('output', { category: 'console', output });
  }

  private sendResponse(req: DapRequest, body: Record<string, unknown>): void {
    this.onDidSendMessageEmitter.fire({
      seq: this.seq++,
      type: 'response',
      request_seq: req.seq,
      success: true,
      command: req.command,
      body,
    } as unknown as vscode.DebugProtocolMessage);
  }

  private sendError(req: DapRequest, message: string): void {
    this.onDidSendMessageEmitter.fire({
      seq: this.seq++,
      type: 'response',
      request_seq: req.seq,
      success: false,
      command: req.command,
      message,
    } as unknown as vscode.DebugProtocolMessage);
  }

  private sendEvent(event: string, body?: Record<string, unknown>): void {
    this.onDidSendMessageEmitter.fire({
      seq: this.seq++,
      type: 'event',
      event,
      body,
    } as unknown as vscode.DebugProtocolMessage);
  }
}

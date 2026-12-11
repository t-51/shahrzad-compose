import { EventEmitter } from 'events';
import * as net from 'net';

export const JDWP_HANDSHAKE = 'JDWP-Handshake';

export interface JdwpIdSizes {
  fieldIDSize: number;
  methodIDSize: number;
  objectIDSize: number;
  referenceTypeIDSize: number;
  frameIDSize: number;
}

export interface JdwpLocation {
  typeTag: number;
  classID: bigint;
  methodID: bigint;
  index: bigint;
}

export interface JdwpMethodInfo {
  methodID: bigint;
  name: string;
  signature: string;
  modBits: number;
}

export interface JdwpFieldInfo {
  fieldID: bigint;
  name: string;
  signature: string;
  modBits: number;
}

export interface JdwpLineEntry {
  lineCodeIndex: bigint;
  lineNumber: number;
}

export interface JdwpVariableSlot {
  codeIndex: bigint;
  name: string;
  signature: string;
  length: number;
  slot: number;
}

export interface JdwpFrameInfo {
  frameID: bigint;
  location: JdwpLocation;
}

export interface JdwpValue {
  tag: number;
  value: string | number | bigint | boolean | null;
}

export interface JdwpEventItem {
  eventKind: number;
  requestID: number;
  threadID?: bigint;
  location?: JdwpLocation;
  refTypeTag?: number;
  typeID?: bigint;
  signature?: string;
  exception?: JdwpValue;
  catchLocation?: JdwpLocation;
}

export const JdwpEventKind = {
  SINGLE_STEP: 1,
  BREAKPOINT: 2,
  EXCEPTION: 4,
  CLASS_PREPARE: 8,
  VM_START: 90,
  VM_DEATH: 99,
} as const;

export const JdwpStepSize = {
  MIN: 0,
  LINE: 1,
} as const;

export const JdwpStepDepth = {
  INTO: 0,
  OVER: 1,
  OUT: 2,
} as const;

const PRIMITIVE_TAGS = new Set([66, 67, 68, 70, 73, 74, 83, 86, 90]);

export class JdwpBufferWriter {
  private chunks: Buffer[] = [];

  writeUInt8(val: number): this {
    const b = Buffer.alloc(1);
    b.writeUInt8(val & 0xff, 0);
    this.chunks.push(b);
    return this;
  }

  writeInt8(val: number): this {
    const b = Buffer.alloc(1);
    b.writeInt8(val | 0, 0);
    this.chunks.push(b);
    return this;
  }

  writeUInt16(val: number): this {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(val & 0xffff, 0);
    this.chunks.push(b);
    return this;
  }

  writeInt16(val: number): this {
    const b = Buffer.alloc(2);
    b.writeInt16BE(val | 0, 0);
    this.chunks.push(b);
    return this;
  }

  writeUInt32(val: number): this {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(val >>> 0, 0);
    this.chunks.push(b);
    return this;
  }

  writeInt32(val: number): this {
    const b = Buffer.alloc(4);
    b.writeInt32BE(val | 0, 0);
    this.chunks.push(b);
    return this;
  }

  writeInt64(val: bigint): this {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(val, 0);
    this.chunks.push(b);
    return this;
  }

  writeFloat(val: number): this {
    const b = Buffer.alloc(4);
    b.writeFloatBE(val, 0);
    this.chunks.push(b);
    return this;
  }

  writeDouble(val: number): this {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(val, 0);
    this.chunks.push(b);
    return this;
  }

  writeId(val: bigint, size: number): this {
    const b = Buffer.alloc(size);
    if (size === 4) {
      b.writeUInt32BE(Number(val & 0xffffffffn), 0);
    } else if (size === 8) {
      b.writeBigUInt64BE(val, 0);
    } else {
      let tmp = val;
      for (let i = size - 1; i >= 0; i--) {
        b[i] = Number(tmp & 0xffn);
        tmp >>= 8n;
      }
    }
    this.chunks.push(b);
    return this;
  }

  writeString(str: string): this {
    const utf8 = Buffer.from(str, 'utf8');
    this.writeUInt32(utf8.length);
    this.chunks.push(utf8);
    return this;
  }

  writeLocation(loc: JdwpLocation, sizes: JdwpIdSizes): this {
    this.writeUInt8(loc.typeTag);
    this.writeId(loc.classID, sizes.referenceTypeIDSize);
    this.writeId(loc.methodID, sizes.methodIDSize);
    this.writeInt64(loc.index);
    return this;
  }

  writeUntaggedValue(tag: number, value: JdwpValue['value'], sizes: JdwpIdSizes): this {
    switch (tag) {
      case 66: // 'B' byte
        return this.writeInt8(Number(value ?? 0));
      case 67: // 'C' char
        return this.writeUInt16(Number(value ?? 0));
      case 83: // 'S' short
        return this.writeInt16(Number(value ?? 0));
      case 73: // 'I' int
        return this.writeInt32(Number(value ?? 0));
      case 90: // 'Z' boolean
        return this.writeUInt8(value ? 1 : 0);
      case 74: // 'J' long
        return this.writeInt64(typeof value === 'bigint' ? value : BigInt(value ?? 0));
      case 70: // 'F' float
        return this.writeFloat(Number(value ?? 0));
      case 68: // 'D' double
        return this.writeDouble(Number(value ?? 0));
      case 86: // 'V' void
        return this;
      default: {
        const id = value === null ? 0n : typeof value === 'bigint' ? value : BigInt(value);
        return this.writeId(id, sizes.objectIDSize);
      }
    }
  }

  writeTaggedValue(val: JdwpValue, sizes: JdwpIdSizes): this {
    this.writeUInt8(val.tag);
    return this.writeUntaggedValue(val.tag, val.value, sizes);
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

export class JdwpBufferReader {
  private offset = 0;

  constructor(private readonly buf: Buffer) {}

  remaining(): number {
    return this.buf.length - this.offset;
  }

  readUInt8(): number {
    const v = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt8(): number {
    const v = this.buf.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readUInt16(): number {
    const v = this.buf.readUInt16BE(this.offset);
    this.offset += 2;
    return v;
  }

  readInt16(): number {
    const v = this.buf.readInt16BE(this.offset);
    this.offset += 2;
    return v;
  }

  readInt32(): number {
    const v = this.buf.readInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readUInt32(): number {
    const v = this.buf.readUInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readInt64(): bigint {
    const v = this.buf.readBigInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  readFloat(): number {
    const v = this.buf.readFloatBE(this.offset);
    this.offset += 4;
    return v;
  }

  readDouble(): number {
    const v = this.buf.readDoubleBE(this.offset);
    this.offset += 8;
    return v;
  }

  readId(size: number): bigint {
    let val = 0n;
    if (size === 4) {
      val = BigInt(this.buf.readUInt32BE(this.offset));
    } else if (size === 8) {
      val = this.buf.readBigUInt64BE(this.offset);
    } else {
      for (let i = 0; i < size; i++) {
        val = (val << 8n) | BigInt(this.buf[this.offset + i]);
      }
    }
    this.offset += size;
    return val;
  }

  readString(): string {
    const len = this.readUInt32();
    const s = this.buf.toString('utf8', this.offset, this.offset + len);
    this.offset += len;
    return s;
  }

  readLocation(sizes: JdwpIdSizes): JdwpLocation {
    const typeTag = this.readUInt8();
    const classID = this.readId(sizes.referenceTypeIDSize);
    const methodID = this.readId(sizes.methodIDSize);
    const index = this.readInt64();
    return { typeTag, classID, methodID, index };
  }

  readUntaggedValue(tag: number, sizes: JdwpIdSizes): JdwpValue {
    switch (tag) {
      case 66: // 'B' byte
        return { tag, value: this.readInt8() };
      case 67: // 'C' char (UTF-16)
        return { tag, value: this.readUInt16() };
      case 83: // 'S' short
        return { tag, value: this.readInt16() };
      case 73: // 'I' int
        return { tag, value: this.readInt32() };
      case 90: // 'Z' boolean
        return { tag, value: this.readUInt8() !== 0 };
      case 74: // 'J' long
        return { tag, value: this.readInt64() };
      case 70: // 'F' float
        return { tag, value: this.readFloat() };
      case 68: // 'D' double
        return { tag, value: this.readDouble() };
      case 86: // 'V' void
        return { tag, value: null };
      default: {
        const id = this.readId(sizes.objectIDSize);
        return { tag, value: id === 0n ? null : id };
      }
    }
  }

  readTaggedValue(sizes: JdwpIdSizes): JdwpValue {
    const tag = this.readUInt8();
    return this.readUntaggedValue(tag, sizes);
  }
}

export function encodeJdwpCommandPacket(
  id: number,
  commandSet: number,
  command: number,
  payload: Buffer = Buffer.alloc(0)
): Buffer {
  const packet = Buffer.alloc(11 + payload.length);
  packet.writeUInt32BE(11 + payload.length, 0);
  packet.writeUInt32BE(id >>> 0, 4);
  packet.writeUInt8(0x00, 8);
  packet.writeUInt8(commandSet & 0xff, 9);
  packet.writeUInt8(command & 0xff, 10);
  payload.copy(packet, 11);
  return packet;
}

export function parseCompositeEventPayload(
  payload: Buffer,
  sizes: JdwpIdSizes
): { suspendPolicy: number; events: JdwpEventItem[] } {
  const reader = new JdwpBufferReader(payload);
  const suspendPolicy = reader.readUInt8();
  const count = reader.readInt32();
  const events: JdwpEventItem[] = [];

  for (let i = 0; i < count; i++) {
    const eventKind = reader.readUInt8();
    const requestID = reader.readInt32();
    const item: JdwpEventItem = { eventKind, requestID };

    if (eventKind === JdwpEventKind.VM_START) {
      item.threadID = reader.readId(sizes.objectIDSize);
    } else if (
      eventKind === JdwpEventKind.SINGLE_STEP ||
      eventKind === JdwpEventKind.BREAKPOINT
    ) {
      item.threadID = reader.readId(sizes.objectIDSize);
      item.location = reader.readLocation(sizes);
    } else if (eventKind === JdwpEventKind.EXCEPTION) {
      item.threadID = reader.readId(sizes.objectIDSize);
      item.location = reader.readLocation(sizes);
      item.exception = reader.readTaggedValue(sizes);
      item.catchLocation = reader.readLocation(sizes);
    } else if (eventKind === JdwpEventKind.CLASS_PREPARE) {
      item.threadID = reader.readId(sizes.objectIDSize);
      item.refTypeTag = reader.readUInt8();
      item.typeID = reader.readId(sizes.referenceTypeIDSize);
      item.signature = reader.readString();
      reader.readInt32(); // status
    } else if (eventKind === JdwpEventKind.VM_DEATH) {
      // No extra fields
    } else {
      events.push(item);
      break;
    }

    events.push(item);
  }

  return { suspendPolicy, events };
}

export class JdwpClient extends EventEmitter {
  private socket?: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private handshakeComplete = false;
  private nextPacketId = 1;
  private pending = new Map<number, { resolve: (buf: Buffer) => void; reject: (err: Error) => void }>();

  idSizes: JdwpIdSizes = {
    fieldIDSize: 8,
    methodIDSize: 8,
    objectIDSize: 8,
    referenceTypeIDSize: 8,
    frameIDSize: 8,
  };

  async connect(host: string, port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection({ host, port });
      this.socket = sock;
      let resolved = false;

      const onError = (err: Error) => {
        if (!resolved) reject(err);
        this.emit('error', err);
      };

      sock.on('error', onError);
      sock.on('close', () => {
        for (const p of this.pending.values()) {
          p.reject(new Error('JDWP socket closed'));
        }
        this.pending.clear();
        this.emit('close');
      });

      sock.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!this.handshakeComplete) {
          if (this.buffer.length >= JDWP_HANDSHAKE.length) {
            const reply = this.buffer.subarray(0, JDWP_HANDSHAKE.length).toString('ascii');
            this.buffer = this.buffer.subarray(JDWP_HANDSHAKE.length);
            if (reply !== JDWP_HANDSHAKE) {
              const err = new Error(`Invalid JDWP handshake reply: ${reply}`);
              if (!resolved) reject(err);
              sock.destroy();
              return;
            }
            this.handshakeComplete = true;
            resolved = true;
            resolve();
            this.drainPackets();
          }
          return;
        }
        this.drainPackets();
      });

      sock.on('connect', () => {
        sock.write(Buffer.from(JDWP_HANDSHAKE, 'ascii'));
      });
    });

    await this.queryIdSizes();
  }

  private drainPackets(): void {
    while (this.buffer.length >= 11) {
      const length = this.buffer.readUInt32BE(0);
      if (length < 11 || this.buffer.length < length) break;
      const packet = this.buffer.subarray(0, length);
      this.buffer = this.buffer.subarray(length);
      this.handlePacket(packet);
    }
  }

  private handlePacket(packet: Buffer): void {
    const id = packet.readUInt32BE(4);
    const flags = packet.readUInt8(8);
    const payload = packet.subarray(11);

    if ((flags & 0x80) !== 0) {
      const errorCode = packet.readUInt16BE(9);
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (errorCode !== 0) {
        entry.reject(new Error(`JDWP error code ${errorCode}`));
      } else {
        entry.resolve(payload);
      }
      return;
    }

    const cmdSet = packet.readUInt8(9);
    const cmd = packet.readUInt8(10);
    if (cmdSet === 64 && cmd === 100) {
      const parsed = parseCompositeEventPayload(payload, this.idSizes);
      this.emit('events', parsed);
    }
  }

  sendCommand(commandSet: number, command: number, payload: Buffer = Buffer.alloc(0)): Promise<Buffer> {
    if (!this.socket || !this.handshakeComplete) {
      return Promise.reject(new Error('JDWP client not connected'));
    }
    const id = this.nextPacketId++;
    const packet = encodeJdwpCommandPacket(id, commandSet, command, payload);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket!.write(packet);
    });
  }

  private async queryIdSizes(): Promise<void> {
    const res = await this.sendCommand(1, 7);
    const r = new JdwpBufferReader(res);
    this.idSizes = {
      fieldIDSize: r.readInt32(),
      methodIDSize: r.readInt32(),
      objectIDSize: r.readInt32(),
      referenceTypeIDSize: r.readInt32(),
      frameIDSize: r.readInt32(),
    };
  }

  async classesBySignature(signature: string): Promise<Array<{ refTypeTag: number; typeID: bigint; status: number }>> {
    const w = new JdwpBufferWriter().writeString(signature);
    const res = await this.sendCommand(1, 2, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const out: Array<{ refTypeTag: number; typeID: bigint; status: number }> = [];
    for (let i = 0; i < count; i++) {
      out.push({
        refTypeTag: r.readUInt8(),
        typeID: r.readId(this.idSizes.referenceTypeIDSize),
        status: r.readInt32(),
      });
    }
    return out;
  }

  async allClasses(): Promise<Array<{ refTypeTag: number; typeID: bigint; signature: string; status: number }>> {
    try {
      const res = await this.sendCommand(1, 3);
      const r = new JdwpBufferReader(res);
      const count = r.readInt32();
      const out: Array<{ refTypeTag: number; typeID: bigint; signature: string; status: number }> = [];
      for (let i = 0; i < count; i++) {
        out.push({
          refTypeTag: r.readUInt8(),
          typeID: r.readId(this.idSizes.referenceTypeIDSize),
          signature: r.readString(),
          status: r.readInt32(),
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async createString(value: string): Promise<bigint> {
    const w = new JdwpBufferWriter().writeString(value);
    const res = await this.sendCommand(1, 11, w.toBuffer());
    return new JdwpBufferReader(res).readId(this.idSizes.objectIDSize);
  }

  async sourceFile(refTypeID: bigint): Promise<string | undefined> {
    try {
      const w = new JdwpBufferWriter().writeId(refTypeID, this.idSizes.referenceTypeIDSize);
      const res = await this.sendCommand(2, 7, w.toBuffer());
      return new JdwpBufferReader(res).readString();
    } catch {
      return undefined;
    }
  }

  async signature(refTypeID: bigint): Promise<string | undefined> {
    try {
      const w = new JdwpBufferWriter().writeId(refTypeID, this.idSizes.referenceTypeIDSize);
      const res = await this.sendCommand(2, 1, w.toBuffer());
      return new JdwpBufferReader(res).readString();
    } catch {
      return undefined;
    }
  }

  async superclass(classID: bigint): Promise<bigint> {
    try {
      const w = new JdwpBufferWriter().writeId(classID, this.idSizes.referenceTypeIDSize);
      const res = await this.sendCommand(3, 1, w.toBuffer());
      return new JdwpBufferReader(res).readId(this.idSizes.referenceTypeIDSize);
    } catch {
      return 0n;
    }
  }

  async fields(refTypeID: bigint): Promise<JdwpFieldInfo[]> {
    try {
      const w = new JdwpBufferWriter().writeId(refTypeID, this.idSizes.referenceTypeIDSize);
      const res = await this.sendCommand(2, 4, w.toBuffer());
      const r = new JdwpBufferReader(res);
      const count = r.readInt32();
      const out: JdwpFieldInfo[] = [];
      for (let i = 0; i < count; i++) {
        out.push({
          fieldID: r.readId(this.idSizes.fieldIDSize),
          name: r.readString(),
          signature: r.readString(),
          modBits: r.readInt32(),
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async referenceTypeGetValues(refTypeID: bigint, fieldIDs: bigint[]): Promise<JdwpValue[]> {
    if (fieldIDs.length === 0) return [];
    const w = new JdwpBufferWriter()
      .writeId(refTypeID, this.idSizes.referenceTypeIDSize)
      .writeInt32(fieldIDs.length);
    for (const fid of fieldIDs) {
      w.writeId(fid, this.idSizes.fieldIDSize);
    }
    const res = await this.sendCommand(2, 6, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const out: JdwpValue[] = [];
    for (let i = 0; i < count; i++) {
      out.push(r.readTaggedValue(this.idSizes));
    }
    return out;
  }

  async methods(refTypeID: bigint): Promise<JdwpMethodInfo[]> {
    const w = new JdwpBufferWriter().writeId(refTypeID, this.idSizes.referenceTypeIDSize);
    const res = await this.sendCommand(2, 5, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const out: JdwpMethodInfo[] = [];
    for (let i = 0; i < count; i++) {
      out.push({
        methodID: r.readId(this.idSizes.methodIDSize),
        name: r.readString(),
        signature: r.readString(),
        modBits: r.readInt32(),
      });
    }
    return out;
  }

  async objectReferenceType(objectID: bigint): Promise<{ refTypeTag: number; typeID: bigint } | undefined> {
    try {
      const w = new JdwpBufferWriter().writeId(objectID, this.idSizes.objectIDSize);
      const res = await this.sendCommand(9, 1, w.toBuffer());
      const r = new JdwpBufferReader(res);
      return {
        refTypeTag: r.readUInt8(),
        typeID: r.readId(this.idSizes.referenceTypeIDSize),
      };
    } catch {
      return undefined;
    }
  }

  async objectGetValues(objectID: bigint, fieldIDs: bigint[]): Promise<JdwpValue[]> {
    if (fieldIDs.length === 0) return [];
    const w = new JdwpBufferWriter()
      .writeId(objectID, this.idSizes.objectIDSize)
      .writeInt32(fieldIDs.length);
    for (const fid of fieldIDs) {
      w.writeId(fid, this.idSizes.fieldIDSize);
    }
    const res = await this.sendCommand(9, 2, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const out: JdwpValue[] = [];
    for (let i = 0; i < count; i++) {
      out.push(r.readTaggedValue(this.idSizes));
    }
    return out;
  }

  async objectSetValues(
    objectID: bigint,
    values: Array<{ fieldID: bigint; value: JdwpValue }>
  ): Promise<void> {
    if (values.length === 0) return;
    const w = new JdwpBufferWriter()
      .writeId(objectID, this.idSizes.objectIDSize)
      .writeInt32(values.length);
    for (const item of values) {
      w.writeId(item.fieldID, this.idSizes.fieldIDSize);
      w.writeUntaggedValue(item.value.tag, item.value.value, this.idSizes);
    }
    await this.sendCommand(9, 3, w.toBuffer());
  }

  async arrayLength(arrayID: bigint): Promise<number> {
    try {
      const w = new JdwpBufferWriter().writeId(arrayID, this.idSizes.objectIDSize);
      const res = await this.sendCommand(13, 1, w.toBuffer());
      return new JdwpBufferReader(res).readInt32();
    } catch {
      return 0;
    }
  }

  async arrayGetValues(arrayID: bigint, firstIndex: number, length: number): Promise<JdwpValue[]> {
    if (length <= 0) return [];
    const w = new JdwpBufferWriter()
      .writeId(arrayID, this.idSizes.objectIDSize)
      .writeInt32(firstIndex)
      .writeInt32(length);
    const res = await this.sendCommand(13, 2, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const componentTag = r.readUInt8();
    const count = r.readInt32();
    const out: JdwpValue[] = [];
    const isPrimitive = PRIMITIVE_TAGS.has(componentTag);
    for (let i = 0; i < count; i++) {
      out.push(
        isPrimitive
          ? r.readUntaggedValue(componentTag, this.idSizes)
          : r.readTaggedValue(this.idSizes)
      );
    }
    return out;
  }

  async lineTable(refTypeID: bigint, methodID: bigint): Promise<JdwpLineEntry[]> {
    try {
      const w = new JdwpBufferWriter()
        .writeId(refTypeID, this.idSizes.referenceTypeIDSize)
        .writeId(methodID, this.idSizes.methodIDSize);
      const res = await this.sendCommand(6, 1, w.toBuffer());
      const r = new JdwpBufferReader(res);
      r.readInt64(); // start
      r.readInt64(); // end
      const count = r.readInt32();
      const lines: JdwpLineEntry[] = [];
      for (let i = 0; i < count; i++) {
        lines.push({
          lineCodeIndex: r.readInt64(),
          lineNumber: r.readInt32(),
        });
      }
      return lines;
    } catch {
      return [];
    }
  }

  async variableTable(refTypeID: bigint, methodID: bigint): Promise<JdwpVariableSlot[]> {
    try {
      const w = new JdwpBufferWriter()
        .writeId(refTypeID, this.idSizes.referenceTypeIDSize)
        .writeId(methodID, this.idSizes.methodIDSize);
      const res = await this.sendCommand(6, 2, w.toBuffer());
      const r = new JdwpBufferReader(res);
      r.readInt32(); // argCnt
      const slots = r.readInt32();
      const vars: JdwpVariableSlot[] = [];
      for (let i = 0; i < slots; i++) {
        vars.push({
          codeIndex: r.readInt64(),
          name: r.readString(),
          signature: r.readString(),
          length: r.readInt32(),
          slot: r.readInt32(),
        });
      }
      return vars;
    } catch {
      return [];
    }
  }

  async setBreakpoint(location: JdwpLocation): Promise<number> {
    const w = new JdwpBufferWriter()
      .writeUInt8(JdwpEventKind.BREAKPOINT)
      .writeUInt8(2) // SUSPEND_ALL
      .writeInt32(1) // 1 modifier
      .writeUInt8(7) // LocationOnly
      .writeLocation(location, this.idSizes);
    const res = await this.sendCommand(15, 1, w.toBuffer());
    return new JdwpBufferReader(res).readInt32();
  }

  async setClassPrepare(classPattern: string): Promise<number> {
    const w = new JdwpBufferWriter()
      .writeUInt8(JdwpEventKind.CLASS_PREPARE)
      .writeUInt8(0) // SUSPEND_NONE
      .writeInt32(1) // 1 modifier
      .writeUInt8(5) // ClassMatch
      .writeString(classPattern);
    const res = await this.sendCommand(15, 1, w.toBuffer());
    return new JdwpBufferReader(res).readInt32();
  }

  async setExceptionRequest(caught: boolean, uncaught: boolean): Promise<number> {
    const w = new JdwpBufferWriter()
      .writeUInt8(JdwpEventKind.EXCEPTION)
      .writeUInt8(2) // SUSPEND_ALL
      .writeInt32(1) // 1 modifier
      .writeUInt8(8) // ExceptionOnly
      .writeId(0n, this.idSizes.referenceTypeIDSize) // all exception types
      .writeUInt8(caught ? 1 : 0)
      .writeUInt8(uncaught ? 1 : 0);
    const res = await this.sendCommand(15, 1, w.toBuffer());
    return new JdwpBufferReader(res).readInt32();
  }

  async setStepRequest(threadID: bigint, size: number, depth: number): Promise<number> {
    const w = new JdwpBufferWriter()
      .writeUInt8(JdwpEventKind.SINGLE_STEP)
      .writeUInt8(2) // SUSPEND_ALL
      .writeInt32(1)
      .writeUInt8(10) // Step modifier
      .writeId(threadID, this.idSizes.objectIDSize)
      .writeInt32(size)
      .writeInt32(depth);
    const res = await this.sendCommand(15, 1, w.toBuffer());
    return new JdwpBufferReader(res).readInt32();
  }

  async clearEventRequest(eventKind: number, requestID: number): Promise<void> {
    const w = new JdwpBufferWriter().writeUInt8(eventKind).writeInt32(requestID);
    await this.sendCommand(15, 2, w.toBuffer());
  }

  async allThreads(): Promise<bigint[]> {
    const res = await this.sendCommand(1, 4);
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const out: bigint[] = [];
    for (let i = 0; i < count; i++) {
      out.push(r.readId(this.idSizes.objectIDSize));
    }
    return out;
  }

  async threadName(threadID: bigint): Promise<string> {
    try {
      const w = new JdwpBufferWriter().writeId(threadID, this.idSizes.objectIDSize);
      const res = await this.sendCommand(11, 1, w.toBuffer());
      return new JdwpBufferReader(res).readString();
    } catch {
      return `Thread-${threadID}`;
    }
  }

  async threadFrames(threadID: bigint, start = 0, length = 30): Promise<JdwpFrameInfo[]> {
    try {
      const w = new JdwpBufferWriter()
        .writeId(threadID, this.idSizes.objectIDSize)
        .writeInt32(start)
        .writeInt32(length);
      const res = await this.sendCommand(11, 6, w.toBuffer());
      const r = new JdwpBufferReader(res);
      const count = r.readInt32();
      const out: JdwpFrameInfo[] = [];
      for (let i = 0; i < count; i++) {
        out.push({
          frameID: r.readId(this.idSizes.frameIDSize),
          location: r.readLocation(this.idSizes),
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async frameGetValues(
    threadID: bigint,
    frameID: bigint,
    slots: Array<{ slot: number; sigbyte: number }>
  ): Promise<JdwpValue[]> {
    if (slots.length === 0) return [];
    const w = new JdwpBufferWriter()
      .writeId(threadID, this.idSizes.objectIDSize)
      .writeId(frameID, this.idSizes.frameIDSize)
      .writeInt32(slots.length);
    for (const s of slots) {
      w.writeInt32(s.slot).writeUInt8(s.sigbyte);
    }
    const res = await this.sendCommand(16, 1, w.toBuffer());
    const r = new JdwpBufferReader(res);
    const count = r.readInt32();
    const values: JdwpValue[] = [];
    for (let i = 0; i < count; i++) {
      values.push(r.readTaggedValue(this.idSizes));
    }
    return values;
  }

  async frameSetValues(
    threadID: bigint,
    frameID: bigint,
    slots: Array<{ slot: number; value: JdwpValue }>
  ): Promise<void> {
    if (slots.length === 0) return;
    const w = new JdwpBufferWriter()
      .writeId(threadID, this.idSizes.objectIDSize)
      .writeId(frameID, this.idSizes.frameIDSize)
      .writeInt32(slots.length);
    for (const s of slots) {
      w.writeInt32(s.slot);
      w.writeTaggedValue(s.value, this.idSizes);
    }
    await this.sendCommand(16, 2, w.toBuffer());
  }

  async frameThisObject(threadID: bigint, frameID: bigint): Promise<JdwpValue | undefined> {
    try {
      const w = new JdwpBufferWriter()
        .writeId(threadID, this.idSizes.objectIDSize)
        .writeId(frameID, this.idSizes.frameIDSize);
      const res = await this.sendCommand(16, 3, w.toBuffer());
      return new JdwpBufferReader(res).readTaggedValue(this.idSizes);
    } catch {
      return undefined;
    }
  }

  async stringValue(stringObjectID: bigint): Promise<string | undefined> {
    try {
      const w = new JdwpBufferWriter().writeId(stringObjectID, this.idSizes.objectIDSize);
      const res = await this.sendCommand(10, 1, w.toBuffer());
      return new JdwpBufferReader(res).readString();
    } catch {
      return undefined;
    }
  }

  async resume(): Promise<void> {
    await this.sendCommand(1, 9);
  }

  async suspend(): Promise<void> {
    await this.sendCommand(1, 8);
  }

  dispose(): void {
    if (this.socket) {
      this.socket.destroy();
      this.socket = undefined;
    }
  }
}

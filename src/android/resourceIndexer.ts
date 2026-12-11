import * as fs from 'fs';
import * as path from 'path';

export type AndroidResourceType =
  | 'string'
  | 'color'
  | 'dimen'
  | 'style'
  | 'bool'
  | 'integer'
  | 'array'
  | 'drawable'
  | 'mipmap'
  | 'layout'
  | 'id'
  | 'raw'
  | 'font'
  | 'xml';

export interface AndroidResourceSymbol {
  type: AndroidResourceType;
  name: string;
  filePath: string;
  line: number;
  preview?: string;
}

export interface AndroidImportSymbol {
  symbol: string;
  fqn: string;
  category: string;
  detail?: string;
}

export const ANDROID_IMPORT_CATALOG: AndroidImportSymbol[] = [
  // Compose Foundation & Layout
  { symbol: 'Row', fqn: 'androidx.compose.foundation.layout.Row', category: 'Compose Layout' },
  { symbol: 'Column', fqn: 'androidx.compose.foundation.layout.Column', category: 'Compose Layout' },
  { symbol: 'Box', fqn: 'androidx.compose.foundation.layout.Box', category: 'Compose Layout' },
  { symbol: 'Spacer', fqn: 'androidx.compose.foundation.layout.Spacer', category: 'Compose Layout' },
  { symbol: 'fillMaxSize', fqn: 'androidx.compose.foundation.layout.fillMaxSize', category: 'Compose Layout' },
  { symbol: 'fillMaxWidth', fqn: 'androidx.compose.foundation.layout.fillMaxWidth', category: 'Compose Layout' },
  { symbol: 'fillMaxHeight', fqn: 'androidx.compose.foundation.layout.fillMaxHeight', category: 'Compose Layout' },
  { symbol: 'height', fqn: 'androidx.compose.foundation.layout.height', category: 'Compose Layout' },
  { symbol: 'width', fqn: 'androidx.compose.foundation.layout.width', category: 'Compose Layout' },
  { symbol: 'size', fqn: 'androidx.compose.foundation.layout.size', category: 'Compose Layout' },
  { symbol: 'padding', fqn: 'androidx.compose.foundation.layout.padding', category: 'Compose Layout' },
  { symbol: 'Arrangement', fqn: 'androidx.compose.foundation.layout.Arrangement', category: 'Compose Layout' },
  { symbol: 'PaddingValues', fqn: 'androidx.compose.foundation.layout.PaddingValues', category: 'Compose Layout' },
  { symbol: 'background', fqn: 'androidx.compose.foundation.background', category: 'Compose Foundation' },
  { symbol: 'clickable', fqn: 'androidx.compose.foundation.clickable', category: 'Compose Foundation' },
  { symbol: 'Image', fqn: 'androidx.compose.foundation.Image', category: 'Compose Foundation' },
  { symbol: 'verticalScroll', fqn: 'androidx.compose.foundation.verticalScroll', category: 'Compose Foundation' },
  { symbol: 'rememberScrollState', fqn: 'androidx.compose.foundation.rememberScrollState', category: 'Compose Foundation' },
  { symbol: 'LazyColumn', fqn: 'androidx.compose.foundation.lazy.LazyColumn', category: 'Compose Lazy' },
  { symbol: 'LazyRow', fqn: 'androidx.compose.foundation.lazy.LazyRow', category: 'Compose Lazy' },
  { symbol: 'items', fqn: 'androidx.compose.foundation.lazy.items', category: 'Compose Lazy' },
  { symbol: 'itemsIndexed', fqn: 'androidx.compose.foundation.lazy.itemsIndexed', category: 'Compose Lazy' },
  { symbol: 'RoundedCornerShape', fqn: 'androidx.compose.foundation.shape.RoundedCornerShape', category: 'Compose Shape' },
  { symbol: 'CircleShape', fqn: 'androidx.compose.foundation.shape.CircleShape', category: 'Compose Shape' },

  // Material 3
  { symbol: 'Scaffold', fqn: 'androidx.compose.material3.Scaffold', category: 'Material 3' },
  { symbol: 'TopAppBar', fqn: 'androidx.compose.material3.TopAppBar', category: 'Material 3' },
  { symbol: 'CenterAlignedTopAppBar', fqn: 'androidx.compose.material3.CenterAlignedTopAppBar', category: 'Material 3' },
  { symbol: 'NavigationBar', fqn: 'androidx.compose.material3.NavigationBar', category: 'Material 3' },
  { symbol: 'NavigationBarItem', fqn: 'androidx.compose.material3.NavigationBarItem', category: 'Material 3' },
  { symbol: 'HorizontalDivider', fqn: 'androidx.compose.material3.HorizontalDivider', category: 'Material 3' },
  { symbol: 'Icon', fqn: 'androidx.compose.material3.Icon', category: 'Material 3' },
  { symbol: 'IconButton', fqn: 'androidx.compose.material3.IconButton', category: 'Material 3' },
  { symbol: 'Text', fqn: 'androidx.compose.material3.Text', category: 'Material 3' },
  { symbol: 'Button', fqn: 'androidx.compose.material3.Button', category: 'Material 3' },
  { symbol: 'OutlinedButton', fqn: 'androidx.compose.material3.OutlinedButton', category: 'Material 3' },
  { symbol: 'TextButton', fqn: 'androidx.compose.material3.TextButton', category: 'Material 3' },
  { symbol: 'FilledTonalButton', fqn: 'androidx.compose.material3.FilledTonalButton', category: 'Material 3' },
  { symbol: 'FloatingActionButton', fqn: 'androidx.compose.material3.FloatingActionButton', category: 'Material 3' },
  { symbol: 'Card', fqn: 'androidx.compose.material3.Card', category: 'Material 3' },
  { symbol: 'ElevatedCard', fqn: 'androidx.compose.material3.ElevatedCard', category: 'Material 3' },
  { symbol: 'Surface', fqn: 'androidx.compose.material3.Surface', category: 'Material 3' },
  { symbol: 'TextField', fqn: 'androidx.compose.material3.TextField', category: 'Material 3' },
  { symbol: 'OutlinedTextField', fqn: 'androidx.compose.material3.OutlinedTextField', category: 'Material 3' },
  { symbol: 'MaterialTheme', fqn: 'androidx.compose.material3.MaterialTheme', category: 'Material 3' },
  { symbol: 'Switch', fqn: 'androidx.compose.material3.Switch', category: 'Material 3' },
  { symbol: 'Checkbox', fqn: 'androidx.compose.material3.Checkbox', category: 'Material 3' },
  { symbol: 'CircularProgressIndicator', fqn: 'androidx.compose.material3.CircularProgressIndicator', category: 'Material 3' },
  { symbol: 'LinearProgressIndicator', fqn: 'androidx.compose.material3.LinearProgressIndicator', category: 'Material 3' },
  { symbol: 'AlertDialog', fqn: 'androidx.compose.material3.AlertDialog', category: 'Material 3' },
  { symbol: 'Icons', fqn: 'androidx.compose.material.icons.Icons', category: 'Material Icons' },

  // Compose Runtime & UI
  { symbol: 'Composable', fqn: 'androidx.compose.runtime.Composable', category: 'Compose Runtime' },
  { symbol: 'remember', fqn: 'androidx.compose.runtime.remember', category: 'Compose Runtime' },
  { symbol: 'mutableStateOf', fqn: 'androidx.compose.runtime.mutableStateOf', category: 'Compose Runtime' },
  { symbol: 'mutableIntStateOf', fqn: 'androidx.compose.runtime.mutableIntStateOf', category: 'Compose Runtime' },
  { symbol: 'getValue', fqn: 'androidx.compose.runtime.getValue', category: 'Compose Runtime' },
  { symbol: 'setValue', fqn: 'androidx.compose.runtime.setValue', category: 'Compose Runtime' },
  { symbol: 'LaunchedEffect', fqn: 'androidx.compose.runtime.LaunchedEffect', category: 'Compose Runtime' },
  { symbol: 'DisposableEffect', fqn: 'androidx.compose.runtime.DisposableEffect', category: 'Compose Runtime' },
  { symbol: 'rememberCoroutineScope', fqn: 'androidx.compose.runtime.rememberCoroutineScope', category: 'Compose Runtime' },
  { symbol: 'derivedStateOf', fqn: 'androidx.compose.runtime.derivedStateOf', category: 'Compose Runtime' },
  { symbol: 'collectAsState', fqn: 'androidx.compose.runtime.collectAsState', category: 'Compose Runtime' },
  { symbol: 'Alignment', fqn: 'androidx.compose.ui.Alignment', category: 'Compose UI' },
  { symbol: 'Modifier', fqn: 'androidx.compose.ui.Modifier', category: 'Compose UI' },
  { symbol: 'clip', fqn: 'androidx.compose.ui.draw.clip', category: 'Compose UI' },
  { symbol: 'Color', fqn: 'androidx.compose.ui.graphics.Color', category: 'Compose Graphics' },
  { symbol: 'ContentScale', fqn: 'androidx.compose.ui.layout.ContentScale', category: 'Compose UI' },
  { symbol: 'LocalContext', fqn: 'androidx.compose.ui.platform.LocalContext', category: 'Compose Platform' },
  { symbol: 'painterResource', fqn: 'androidx.compose.ui.res.painterResource', category: 'Compose Resources' },
  { symbol: 'stringResource', fqn: 'androidx.compose.ui.res.stringResource', category: 'Compose Resources' },
  { symbol: 'colorResource', fqn: 'androidx.compose.ui.res.colorResource', category: 'Compose Resources' },
  { symbol: 'dimensionResource', fqn: 'androidx.compose.ui.res.dimensionResource', category: 'Compose Resources' },
  { symbol: 'FontWeight', fqn: 'androidx.compose.ui.text.font.FontWeight', category: 'Compose Text' },
  { symbol: 'TextAlign', fqn: 'androidx.compose.ui.text.style.TextAlign', category: 'Compose Text' },
  { symbol: 'Preview', fqn: 'androidx.compose.ui.tooling.preview.Preview', category: 'Compose Preview' },
  { symbol: 'dp', fqn: 'androidx.compose.ui.unit.dp', category: 'Compose Unit' },
  { symbol: 'sp', fqn: 'androidx.compose.ui.unit.sp', category: 'Compose Unit' },

  // Navigation & Lifecycle & Activity
  { symbol: 'NavHostController', fqn: 'androidx.navigation.NavHostController', category: 'AndroidX Navigation' },
  { symbol: 'NavController', fqn: 'androidx.navigation.NavController', category: 'AndroidX Navigation' },
  { symbol: 'NavHost', fqn: 'androidx.navigation.compose.NavHost', category: 'AndroidX Navigation' },
  { symbol: 'composable', fqn: 'androidx.navigation.compose.composable', category: 'AndroidX Navigation' },
  { symbol: 'rememberNavController', fqn: 'androidx.navigation.compose.rememberNavController', category: 'AndroidX Navigation' },
  { symbol: 'NavType', fqn: 'androidx.navigation.NavType', category: 'AndroidX Navigation' },
  { symbol: 'navArgument', fqn: 'androidx.navigation.navArgument', category: 'AndroidX Navigation' },
  { symbol: 'NavGraph', fqn: 'androidx.navigation.NavGraph', category: 'AndroidX Navigation' },
  { symbol: 'NavBackStackEntry', fqn: 'androidx.navigation.NavBackStackEntry', category: 'AndroidX Navigation' },
  { symbol: 'NavOptions', fqn: 'androidx.navigation.NavOptions', category: 'AndroidX Navigation' },
  { symbol: 'currentBackStackEntryAsState', fqn: 'androidx.navigation.compose.currentBackStackEntryAsState', category: 'AndroidX Navigation' },
  { symbol: 'navigation', fqn: 'androidx.navigation.navigation', category: 'AndroidX Navigation' },
  { symbol: 'dialog', fqn: 'androidx.navigation.compose.dialog', category: 'AndroidX Navigation' },

  // Material Icons (Filled / Outlined / AutoMirrored)
  { symbol: 'Home', fqn: 'androidx.compose.material.icons.filled.Home', category: 'Material Icons Filled' },
  { symbol: 'Search', fqn: 'androidx.compose.material.icons.filled.Search', category: 'Material Icons Filled' },
  { symbol: 'Settings', fqn: 'androidx.compose.material.icons.filled.Settings', category: 'Material Icons Filled' },
  { symbol: 'Menu', fqn: 'androidx.compose.material.icons.filled.Menu', category: 'Material Icons Filled' },
  { symbol: 'Add', fqn: 'androidx.compose.material.icons.filled.Add', category: 'Material Icons Filled' },
  { symbol: 'Close', fqn: 'androidx.compose.material.icons.filled.Close', category: 'Material Icons Filled' },
  { symbol: 'Delete', fqn: 'androidx.compose.material.icons.filled.Delete', category: 'Material Icons Filled' },
  { symbol: 'Edit', fqn: 'androidx.compose.material.icons.filled.Edit', category: 'Material Icons Filled' },
  { symbol: 'Check', fqn: 'androidx.compose.material.icons.filled.Check', category: 'Material Icons Filled' },
  { symbol: 'Star', fqn: 'androidx.compose.material.icons.filled.Star', category: 'Material Icons Filled' },
  { symbol: 'Favorite', fqn: 'androidx.compose.material.icons.filled.Favorite', category: 'Material Icons Filled' },
  { symbol: 'Person', fqn: 'androidx.compose.material.icons.filled.Person', category: 'Material Icons Filled' },
  { symbol: 'Info', fqn: 'androidx.compose.material.icons.filled.Info', category: 'Material Icons Filled' },
  { symbol: 'Share', fqn: 'androidx.compose.material.icons.filled.Share', category: 'Material Icons Filled' },
  { symbol: 'MoreVert', fqn: 'androidx.compose.material.icons.filled.MoreVert', category: 'Material Icons Filled' },
  { symbol: 'Refresh', fqn: 'androidx.compose.material.icons.filled.Refresh', category: 'Material Icons Filled' },
  { symbol: 'Email', fqn: 'androidx.compose.material.icons.filled.Email', category: 'Material Icons Filled' },
  { symbol: 'Lock', fqn: 'androidx.compose.material.icons.filled.Lock', category: 'Material Icons Filled' },
  { symbol: 'Visibility', fqn: 'androidx.compose.material.icons.filled.Visibility', category: 'Material Icons Filled' },
  { symbol: 'VisibilityOff', fqn: 'androidx.compose.material.icons.filled.VisibilityOff', category: 'Material Icons Filled' },
  { symbol: 'Notifications', fqn: 'androidx.compose.material.icons.filled.Notifications', category: 'Material Icons Filled' },
  { symbol: 'Explore', fqn: 'androidx.compose.material.icons.filled.Explore', category: 'Material Icons Filled' },
  { symbol: 'ShoppingCart', fqn: 'androidx.compose.material.icons.filled.ShoppingCart', category: 'Material Icons Filled' },
  { symbol: 'AccountCircle', fqn: 'androidx.compose.material.icons.filled.AccountCircle', category: 'Material Icons Filled' },
  { symbol: 'DarkMode', fqn: 'androidx.compose.material.icons.filled.DarkMode', category: 'Material Icons Filled' },
  { symbol: 'LightMode', fqn: 'androidx.compose.material.icons.filled.LightMode', category: 'Material Icons Filled' },
  { symbol: 'ArrowForward', fqn: 'androidx.compose.material.icons.filled.ArrowForward', category: 'Material Icons Filled' },
  { symbol: 'ArrowDropDown', fqn: 'androidx.compose.material.icons.filled.ArrowDropDown', category: 'Material Icons Filled' },
  { symbol: 'Warning', fqn: 'androidx.compose.material.icons.filled.Warning', category: 'Material Icons Filled' },
  { symbol: 'Error', fqn: 'androidx.compose.material.icons.filled.Error', category: 'Material Icons Filled' },
  { symbol: 'Done', fqn: 'androidx.compose.material.icons.filled.Done', category: 'Material Icons Filled' },
  { symbol: 'PlayArrow', fqn: 'androidx.compose.material.icons.filled.PlayArrow', category: 'Material Icons Filled' },
  { symbol: 'Pause', fqn: 'androidx.compose.material.icons.filled.Pause', category: 'Material Icons Filled' },
  { symbol: 'Stop', fqn: 'androidx.compose.material.icons.filled.Stop', category: 'Material Icons Filled' },
  { symbol: 'ArrowBack', fqn: 'androidx.compose.material.icons.automirrored.filled.ArrowBack', category: 'Material Icons AutoMirrored' },
  { symbol: 'Home', fqn: 'androidx.compose.material.icons.outlined.Home', category: 'Material Icons Outlined' },
  { symbol: 'Search', fqn: 'androidx.compose.material.icons.outlined.Search', category: 'Material Icons Outlined' },
  { symbol: 'Settings', fqn: 'androidx.compose.material.icons.outlined.Settings', category: 'Material Icons Outlined' },
  { symbol: 'FavoriteBorder', fqn: 'androidx.compose.material.icons.outlined.FavoriteBorder', category: 'Material Icons Outlined' },
  { symbol: 'Person', fqn: 'androidx.compose.material.icons.outlined.Person', category: 'Material Icons Outlined' },
  { symbol: 'Delete', fqn: 'androidx.compose.material.icons.outlined.Delete', category: 'Material Icons Outlined' },
  { symbol: 'Edit', fqn: 'androidx.compose.material.icons.outlined.Edit', category: 'Material Icons Outlined' },
  { symbol: 'Info', fqn: 'androidx.compose.material.icons.outlined.Info', category: 'Material Icons Outlined' },

  // Material 3 & Compose Extras
  { symbol: 'ExperimentalMaterial3Api', fqn: 'androidx.compose.material3.ExperimentalMaterial3Api', category: 'Material 3' },
  { symbol: 'ModalNavigationDrawer', fqn: 'androidx.compose.material3.ModalNavigationDrawer', category: 'Material 3' },
  { symbol: 'ModalDrawerSheet', fqn: 'androidx.compose.material3.ModalDrawerSheet', category: 'Material 3' },
  { symbol: 'NavigationDrawerItem', fqn: 'androidx.compose.material3.NavigationDrawerItem', category: 'Material 3' },
  { symbol: 'rememberDrawerState', fqn: 'androidx.compose.material3.rememberDrawerState', category: 'Material 3' },
  { symbol: 'DrawerValue', fqn: 'androidx.compose.material3.DrawerValue', category: 'Material 3' },
  { symbol: 'DropdownMenu', fqn: 'androidx.compose.material3.DropdownMenu', category: 'Material 3' },
  { symbol: 'DropdownMenuItem', fqn: 'androidx.compose.material3.DropdownMenuItem', category: 'Material 3' },
  { symbol: 'SnackbarHost', fqn: 'androidx.compose.material3.SnackbarHost', category: 'Material 3' },
  { symbol: 'SnackbarHostState', fqn: 'androidx.compose.material3.SnackbarHostState', category: 'Material 3' },
  { symbol: 'ModalBottomSheet', fqn: 'androidx.compose.material3.ModalBottomSheet', category: 'Material 3' },
  { symbol: 'FilterChip', fqn: 'androidx.compose.material3.FilterChip', category: 'Material 3' },
  { symbol: 'AssistChip', fqn: 'androidx.compose.material3.AssistChip', category: 'Material 3' },
  { symbol: 'BadgedBox', fqn: 'androidx.compose.material3.BadgedBox', category: 'Material 3' },
  { symbol: 'Badge', fqn: 'androidx.compose.material3.Badge', category: 'Material 3' },
  { symbol: 'TabRow', fqn: 'androidx.compose.material3.TabRow', category: 'Material 3' },
  { symbol: 'Tab', fqn: 'androidx.compose.material3.Tab', category: 'Material 3' },
  { symbol: 'Slider', fqn: 'androidx.compose.material3.Slider', category: 'Material 3' },
  { symbol: 'RadioButton', fqn: 'androidx.compose.material3.RadioButton', category: 'Material 3' },
  { symbol: 'HorizontalPager', fqn: 'androidx.compose.foundation.pager.HorizontalPager', category: 'Compose Pager' },
  { symbol: 'VerticalPager', fqn: 'androidx.compose.foundation.pager.VerticalPager', category: 'Compose Pager' },
  { symbol: 'rememberPagerState', fqn: 'androidx.compose.foundation.pager.rememberPagerState', category: 'Compose Pager' },
  { symbol: 'AnimatedVisibility', fqn: 'androidx.compose.animation.AnimatedVisibility', category: 'Compose Animation' },
  { symbol: 'Crossfade', fqn: 'androidx.compose.animation.Crossfade', category: 'Compose Animation' },
  { symbol: 'animateFloatAsState', fqn: 'androidx.compose.animation.core.animateFloatAsState', category: 'Compose Animation' },
  { symbol: 'animateColorAsState', fqn: 'androidx.compose.animation.animateColorAsState', category: 'Compose Animation' },
  { symbol: 'ImageVector', fqn: 'androidx.compose.ui.graphics.vector.ImageVector', category: 'Compose Graphics' },
  { symbol: 'Brush', fqn: 'androidx.compose.ui.graphics.Brush', category: 'Compose Graphics' },
  { symbol: 'toArgb', fqn: 'androidx.compose.ui.graphics.toArgb', category: 'Compose Graphics' },
  { symbol: 'KeyboardOptions', fqn: 'androidx.compose.foundation.text.KeyboardOptions', category: 'Compose Text' },
  { symbol: 'PasswordVisualTransformation', fqn: 'androidx.compose.ui.text.input.PasswordVisualTransformation', category: 'Compose Text' },
  { symbol: 'VisualTransformation', fqn: 'androidx.compose.ui.text.input.VisualTransformation', category: 'Compose Text' },
  { symbol: 'LocalFocusManager', fqn: 'androidx.compose.ui.platform.LocalFocusManager', category: 'Compose Platform' },
  { symbol: 'LocalUriHandler', fqn: 'androidx.compose.ui.platform.LocalUriHandler', category: 'Compose Platform' },

  // Lifecycle, Coroutines & Android Core
  { symbol: 'ViewModel', fqn: 'androidx.lifecycle.ViewModel', category: 'AndroidX Lifecycle' },
  { symbol: 'viewModel', fqn: 'androidx.lifecycle.viewmodel.compose.viewModel', category: 'AndroidX Lifecycle' },
  { symbol: 'viewModelScope', fqn: 'androidx.lifecycle.viewModelScope', category: 'AndroidX Lifecycle' },
  { symbol: 'collectAsStateWithLifecycle', fqn: 'androidx.lifecycle.compose.collectAsStateWithLifecycle', category: 'AndroidX Lifecycle' },
  { symbol: 'StateFlow', fqn: 'kotlinx.coroutines.flow.StateFlow', category: 'Coroutines Flow' },
  { symbol: 'MutableStateFlow', fqn: 'kotlinx.coroutines.flow.MutableStateFlow', category: 'Coroutines Flow' },
  { symbol: 'SharedFlow', fqn: 'kotlinx.coroutines.flow.SharedFlow', category: 'Coroutines Flow' },
  { symbol: 'MutableSharedFlow', fqn: 'kotlinx.coroutines.flow.MutableSharedFlow', category: 'Coroutines Flow' },
  { symbol: 'Flow', fqn: 'kotlinx.coroutines.flow.Flow', category: 'Coroutines Flow' },
  { symbol: 'asStateFlow', fqn: 'kotlinx.coroutines.flow.asStateFlow', category: 'Coroutines Flow' },
  { symbol: 'update', fqn: 'kotlinx.coroutines.flow.update', category: 'Coroutines Flow' },
  { symbol: 'Dispatchers', fqn: 'kotlinx.coroutines.Dispatchers', category: 'Coroutines' },
  { symbol: 'CoroutineScope', fqn: 'kotlinx.coroutines.CoroutineScope', category: 'Coroutines' },
  { symbol: 'withContext', fqn: 'kotlinx.coroutines.withContext', category: 'Coroutines' },
  { symbol: 'launch', fqn: 'kotlinx.coroutines.launch', category: 'Coroutines' },
  { symbol: 'async', fqn: 'kotlinx.coroutines.async', category: 'Coroutines' },
  { symbol: 'delay', fqn: 'kotlinx.coroutines.delay', category: 'Coroutines' },
  { symbol: 'ComponentActivity', fqn: 'androidx.activity.ComponentActivity', category: 'AndroidX Activity' },
  { symbol: 'setContent', fqn: 'androidx.activity.compose.setContent', category: 'AndroidX Activity' },
  { symbol: 'enableEdgeToEdge', fqn: 'androidx.activity.enableEdgeToEdge', category: 'AndroidX Activity' },
  { symbol: 'AppCompatActivity', fqn: 'androidx.appcompat.app.AppCompatActivity', category: 'AndroidX AppCompat' },
  { symbol: 'Fragment', fqn: 'androidx.fragment.app.Fragment', category: 'AndroidX Fragment' },
  { symbol: 'Context', fqn: 'android.content.Context', category: 'Android Core' },
  { symbol: 'Intent', fqn: 'android.content.Intent', category: 'Android Core' },
  { symbol: 'Bundle', fqn: 'android.os.Bundle', category: 'Android Core' },
  { symbol: 'Uri', fqn: 'android.net.Uri', category: 'Android Core' },
  { symbol: 'Toast', fqn: 'android.widget.Toast', category: 'Android Core' },
  { symbol: 'Log', fqn: 'android.util.Log', category: 'Android Core' },
  { symbol: 'View', fqn: 'android.view.View', category: 'Android Core' },
];

function lineAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content[i] === '\n') line++;
  }
  return line;
}

function sanitizeResourceName(fileName: string): string {
  const withoutNinePatch = fileName.replace(/\.9\.png$/i, '');
  const dot = withoutNinePatch.indexOf('.');
  return dot >= 0 ? withoutNinePatch.slice(0, dot) : withoutNinePatch;
}

export function indexModuleResources(moduleDir: string): AndroidResourceSymbol[] {
  const resDir = path.join(moduleDir, 'src', 'main', 'res');
  if (!fs.existsSync(resDir)) return [];

  const seen = new Set<string>();
  const symbols: AndroidResourceSymbol[] = [];
  const pushSymbol = (sym: AndroidResourceSymbol) => {
    const key = `${sym.type}:${sym.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      symbols.push(sym);
    }
  };

  let resFolders: fs.Dirent[];
  try {
    resFolders = fs.readdirSync(resDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const folder of resFolders) {
    if (!folder.isDirectory()) continue;
    const folderName = folder.name;
    const folderPath = path.join(resDir, folderName);

    let files: fs.Dirent[];
    try {
      files = fs.readdirSync(folderPath, { withFileTypes: true });
    } catch {
      continue;
    }

    if (folderName === 'values' || folderName.startsWith('values-')) {
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.xml')) continue;
        const filePath = path.join(folderPath, f.name);
        let xml = '';
        try {
          xml = fs.readFileSync(filePath, 'utf8');
        } catch {
          continue;
        }

        const valuePatterns: Array<{ regex: RegExp; type: AndroidResourceType }> = [
          { regex: /<string\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/string>/g, type: 'string' },
          { regex: /<color\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/color>/g, type: 'color' },
          { regex: /<dimen\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/dimen>/g, type: 'dimen' },
          { regex: /<bool\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/bool>/g, type: 'bool' },
          { regex: /<integer\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/integer>/g, type: 'integer' },
          { regex: /<style\s+name=["']([^"']+)["'][^>]*(?:>|\/>)/g, type: 'style' },
          { regex: /<(?:string-array|integer-array|array)\s+name=["']([^"']+)["'][^>]*>/g, type: 'array' },
        ];

        for (const pat of valuePatterns) {
          let m: RegExpExecArray | null;
          while ((m = pat.regex.exec(xml)) !== null) {
            const rawName = m[1].trim();
            const resName = pat.type === 'style' ? rawName.replace(/\./g, '_') : rawName;
            pushSymbol({
              type: pat.type,
              name: resName,
              filePath,
              line: lineAt(xml, m.index),
              preview: m[2]?.trim(),
            });
          }
        }
      }
      continue;
    }

    if (folderName === 'layout' || folderName.startsWith('layout-')) {
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.xml')) continue;
        const filePath = path.join(folderPath, f.name);
        pushSymbol({
          type: 'layout',
          name: sanitizeResourceName(f.name),
          filePath,
          line: 1,
          preview: path.relative(moduleDir, filePath),
        });
        try {
          const xml = fs.readFileSync(filePath, 'utf8');
          const idRegex = /android:id\s*=\s*["']@\+?id\/([A-Za-z0-9_]+)["']/g;
          let m: RegExpExecArray | null;
          while ((m = idRegex.exec(xml)) !== null) {
            pushSymbol({
              type: 'id',
              name: m[1],
              filePath,
              line: lineAt(xml, m.index),
              preview: `in ${f.name}`,
            });
          }
        } catch {
          // Ignore unreadable layout
        }
      }
      continue;
    }

    const folderResourceMap: Array<{ prefix: string; type: AndroidResourceType }> = [
      { prefix: 'drawable', type: 'drawable' },
      { prefix: 'mipmap', type: 'mipmap' },
      { prefix: 'raw', type: 'raw' },
      { prefix: 'font', type: 'font' },
      { prefix: 'xml', type: 'xml' },
    ];
    const mapped = folderResourceMap.find(
      (entry) => folderName === entry.prefix || folderName.startsWith(`${entry.prefix}-`)
    );
    if (mapped) {
      for (const f of files) {
        if (!f.isFile() || f.name.startsWith('.')) continue;
        const filePath = path.join(folderPath, f.name);
        pushSymbol({
          type: mapped.type,
          name: sanitizeResourceName(f.name),
          filePath,
          line: 1,
          preview: path.relative(moduleDir, filePath),
        });
      }
    }
  }

  return symbols;
}

export function lookupAndroidImports(
  symbolName: string,
  moduleNamespace?: string
): AndroidImportSymbol[] {
  const results = ANDROID_IMPORT_CATALOG.filter((entry) => entry.symbol === symbolName);
  if (moduleNamespace && (symbolName === 'R' || symbolName === 'BuildConfig')) {
    return [
      {
        symbol: symbolName,
        fqn: `${moduleNamespace}.${symbolName}`,
        category: 'Android Module',
      },
      ...results,
    ];
  }
  return results;
}


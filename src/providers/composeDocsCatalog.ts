export interface ComposeApiDoc {
  symbol: string;
  fqn: string;
  kind: 'Composable' | 'Object' | 'Class' | 'Function' | 'Modifier';
  experimental?: string;
  summary: string;
  signature: string;
  params?: Array<{ name: string; desc: string }>;
}

export const COMPOSE_API_DOCS: Record<string, ComposeApiDoc> = {
  Scaffold: {
    symbol: 'Scaffold',
    fqn: 'androidx.compose.material3.Scaffold',
    kind: 'Composable',
    summary:
      'Material Design 3 basic visual layout structure. Provides slots for TopAppBar, BottomBar, FloatingActionButton, SnackbarHost, and passes innerPadding to content.',
    signature: `@Composable
fun Scaffold(
    modifier: Modifier = Modifier,
    topBar: @Composable () -> Unit = {},
    bottomBar: @Composable () -> Unit = {},
    snackbarHost: @Composable () -> Unit = {},
    floatingActionButton: @Composable () -> Unit = {},
    floatingActionButtonPosition: FabPosition = FabPosition.End,
    containerColor: Color = MaterialTheme.colorScheme.background,
    contentColor: Color = contentColorFor(containerColor),
    contentWindowInsets: WindowInsets = ScaffoldDefaults.contentWindowInsets,
    content: @Composable (PaddingValues) -> Unit
)`,
    params: [
      { name: 'topBar', desc: 'Top app bar slot (typically TopAppBar).' },
      { name: 'bottomBar', desc: 'Bottom bar slot (typically NavigationBar).' },
      { name: 'floatingActionButton', desc: 'Main FloatingActionButton slot.' },
      { name: 'content', desc: 'Main screen content; apply innerPadding to avoid overlap.' },
    ],
  },
  TopAppBar: {
    symbol: 'TopAppBar',
    fqn: 'androidx.compose.material3.TopAppBar',
    kind: 'Composable',
    experimental: 'ExperimentalMaterial3Api',
    summary:
      'Material Design 3 small top app bar displaying title, optional navigationIcon, and actions.',
    signature: `@ExperimentalMaterial3Api
@Composable
fun TopAppBar(
    title: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    navigationIcon: @Composable () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
    windowInsets: WindowInsets = TopAppBarDefaults.windowInsets,
    colors: TopAppBarColors = TopAppBarDefaults.topAppBarColors(),
    scrollBehavior: TopAppBarScrollBehavior? = null
)`,
    params: [
      { name: 'title', desc: 'The title displayed in the top app bar.' },
      { name: 'navigationIcon', desc: 'Icon displayed at the start (e.g. Back or Menu).' },
      { name: 'actions', desc: 'Action IconButtons displayed at the end.' },
      { name: 'colors', desc: 'Use TopAppBarDefaults.topAppBarColors(...).' },
    ],
  },
  CenterAlignedTopAppBar: {
    symbol: 'CenterAlignedTopAppBar',
    fqn: 'androidx.compose.material3.CenterAlignedTopAppBar',
    kind: 'Composable',
    experimental: 'ExperimentalMaterial3Api',
    summary: 'Material 3 TopAppBar with centered title.',
    signature: `@ExperimentalMaterial3Api
@Composable
fun CenterAlignedTopAppBar(
    title: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    navigationIcon: @Composable () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
    colors: TopAppBarColors = TopAppBarDefaults.centerAlignedTopAppBarColors(),
    scrollBehavior: TopAppBarScrollBehavior? = null
)`,
  },
  ModalBottomSheet: {
    symbol: 'ModalBottomSheet',
    fqn: 'androidx.compose.material3.ModalBottomSheet',
    kind: 'Composable',
    experimental: 'ExperimentalMaterial3Api',
    summary: 'Material 3 modal bottom sheet that slides up from the bottom of the screen.',
    signature: `@ExperimentalMaterial3Api
@Composable
fun ModalBottomSheet(
    onDismissRequest: () -> Unit,
    modifier: Modifier = Modifier,
    sheetState: SheetState = rememberModalBottomSheetState(),
    shape: Shape = BottomSheetDefaults.ExpandedShape,
    containerColor: Color = BottomSheetDefaults.ContainerColor,
    content: @Composable ColumnScope.() -> Unit
)`,
  },
  SearchBar: {
    symbol: 'SearchBar',
    fqn: 'androidx.compose.material3.SearchBar',
    kind: 'Composable',
    experimental: 'ExperimentalMaterial3Api',
    summary: 'Material 3 expandable search bar.',
    signature: `@ExperimentalMaterial3Api
@Composable
fun SearchBar(
    inputField: @Composable () -> Unit,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape = SearchBarDefaults.inputFieldShape,
    colors: SearchBarColors = SearchBarDefaults.colors(),
    content: @Composable ColumnScope.() -> Unit
)`,
  },
  FloatingActionButton: {
    symbol: 'FloatingActionButton',
    fqn: 'androidx.compose.material3.FloatingActionButton',
    kind: 'Composable',
    summary: 'Material 3 Floating Action Button (FAB) representing the primary action of a screen.',
    signature: `@Composable
fun FloatingActionButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape = FloatingActionButtonDefaults.shape,
    containerColor: Color = FloatingActionButtonDefaults.containerColor,
    contentColor: Color = contentColorFor(containerColor),
    elevation: FloatingActionButtonElevation = FloatingActionButtonDefaults.elevation(),
    content: @Composable () -> Unit
)`,
  },
  Button: {
    symbol: 'Button',
    fqn: 'androidx.compose.material3.Button',
    kind: 'Composable',
    summary: 'Material 3 Filled Button for high-emphasis actions.',
    signature: `@Composable
fun Button(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.shape,
    colors: ButtonColors = ButtonDefaults.buttonColors(),
    elevation: ButtonElevation? = ButtonDefaults.buttonElevation(),
    border: BorderStroke? = null,
    contentPadding: PaddingValues = ButtonDefaults.ContentPadding,
    content: @Composable RowScope.() -> Unit
)`,
  },
  OutlinedButton: {
    symbol: 'OutlinedButton',
    fqn: 'androidx.compose.material3.OutlinedButton',
    kind: 'Composable',
    summary: 'Material 3 Outlined Button for medium-emphasis actions.',
    signature: `@Composable
fun OutlinedButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.outlinedShape,
    colors: ButtonColors = ButtonDefaults.outlinedButtonColors(),
    border: BorderStroke? = ButtonDefaults.outlinedButtonBorder(enabled),
    content: @Composable RowScope.() -> Unit
)`,
  },
  ElevatedButton: {
    symbol: 'ElevatedButton',
    fqn: 'androidx.compose.material3.ElevatedButton',
    kind: 'Composable',
    summary: 'Material 3 Elevated Button with surface tint and shadow.',
    signature: `@Composable
fun ElevatedButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.elevatedShape,
    colors: ButtonColors = ButtonDefaults.elevatedButtonColors(),
    elevation: ButtonElevation? = ButtonDefaults.elevatedButtonElevation(),
    content: @Composable RowScope.() -> Unit
)`,
  },
  FilledTonalButton: {
    symbol: 'FilledTonalButton',
    fqn: 'androidx.compose.material3.FilledTonalButton',
    kind: 'Composable',
    summary: 'Material 3 Filled Tonal Button using secondaryContainer color.',
    signature: `@Composable
fun FilledTonalButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.filledTonalShape,
    colors: ButtonColors = ButtonDefaults.filledTonalButtonColors(),
    content: @Composable RowScope.() -> Unit
)`,
  },
  TextButton: {
    symbol: 'TextButton',
    fqn: 'androidx.compose.material3.TextButton',
    kind: 'Composable',
    summary: 'Material 3 Text Button for low-emphasis actions.',
    signature: `@Composable
fun TextButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.textShape,
    colors: ButtonColors = ButtonDefaults.textButtonColors(),
    content: @Composable RowScope.() -> Unit
)`,
  },
  ButtonDefaults: {
    symbol: 'ButtonDefaults',
    fqn: 'androidx.compose.material3.ButtonDefaults',
    kind: 'Object',
    summary: 'Contains default colors, shapes, elevations, and paddings used by Material 3 Button variants.',
    signature: `object ButtonDefaults {
    val shape: Shape
    val ContentPadding: PaddingValues
    val MinWidth: Dp
    val MinHeight: Dp

    @Composable
    fun buttonColors(
        containerColor: Color = Color.Unspecified,
        contentColor: Color = Color.Unspecified,
        disabledContainerColor: Color = Color.Unspecified,
        disabledContentColor: Color = Color.Unspecified
    ): ButtonColors

    @Composable
    fun outlinedButtonColors(...): ButtonColors

    @Composable
    fun elevatedButtonColors(...): ButtonColors

    @Composable
    fun filledTonalButtonColors(...): ButtonColors

    @Composable
    fun textButtonColors(...): ButtonColors

    @Composable
    fun buttonElevation(defaultElevation: Dp = 0.dp, pressedElevation: Dp = 0.dp, ...): ButtonElevation
}`,
  },
  Text: {
    symbol: 'Text',
    fqn: 'androidx.compose.material3.Text',
    kind: 'Composable',
    summary: 'High-level Material 3 element that displays text and provides semantics / accessibility information.',
    signature: `@Composable
fun Text(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    fontSize: TextUnit = TextUnit.Unspecified,
    fontStyle: FontStyle? = null,
    fontWeight: FontWeight? = null,
    textAlign: TextAlign? = null,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    style: TextStyle = LocalTextStyle.current
)`,
  },
  OutlinedTextField: {
    symbol: 'OutlinedTextField',
    fqn: 'androidx.compose.material3.OutlinedTextField',
    kind: 'Composable',
    summary: 'Material Design 3 outlined text input field.',
    signature: `@Composable
fun OutlinedTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    label: (@Composable () -> Unit)? = null,
    placeholder: (@Composable () -> Unit)? = null,
    leadingIcon: (@Composable () -> Unit)? = null,
    trailingIcon: (@Composable () -> Unit)? = null,
    isError: Boolean = false,
    singleLine: Boolean = false,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    colors: TextFieldColors = OutlinedTextFieldDefaults.colors()
)`,
  },
  Column: {
    symbol: 'Column',
    fqn: 'androidx.compose.foundation.layout.Column',
    kind: 'Composable',
    summary: 'A layout composable that places its children in a vertical sequence.',
    signature: `@Composable
inline fun Column(
    modifier: Modifier = Modifier,
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    horizontalAlignment: Alignment.Horizontal = Alignment.Start,
    content: @Composable ColumnScope.() -> Unit
)`,
  },
  Row: {
    symbol: 'Row',
    fqn: 'androidx.compose.foundation.layout.Row',
    kind: 'Composable',
    summary: 'A layout composable that places its children in a horizontal sequence.',
    signature: `@Composable
inline fun Row(
    modifier: Modifier = Modifier,
    horizontalArrangement: Arrangement.Horizontal = Arrangement.Start,
    verticalAlignment: Alignment.Vertical = Alignment.Top,
    content: @Composable RowScope.() -> Unit
)`,
  },
  Box: {
    symbol: 'Box',
    fqn: 'androidx.compose.foundation.layout.Box',
    kind: 'Composable',
    summary: 'A layout composable that stacks its children on top of each other.',
    signature: `@Composable
inline fun Box(
    modifier: Modifier = Modifier,
    contentAlignment: Alignment = Alignment.TopStart,
    propagateMinConstraints: Boolean = false,
    content: @Composable BoxScope.() -> Unit
)`,
  },
  Card: {
    symbol: 'Card',
    fqn: 'androidx.compose.material3.Card',
    kind: 'Composable',
    summary: 'Material 3 filled card container.',
    signature: `@Composable
fun Card(
    modifier: Modifier = Modifier,
    shape: Shape = CardDefaults.shape,
    colors: CardColors = CardDefaults.cardColors(),
    elevation: CardElevation = CardDefaults.cardElevation(),
    border: BorderStroke? = null,
    content: @Composable ColumnScope.() -> Unit
)`,
  },
  Surface: {
    symbol: 'Surface',
    fqn: 'androidx.compose.material3.Surface',
    kind: 'Composable',
    summary: 'Material 3 surface container handling background color, shape, elevation, and border.',
    signature: `@Composable
fun Surface(
    modifier: Modifier = Modifier,
    shape: Shape = RectangleShape,
    color: Color = MaterialTheme.colorScheme.surface,
    contentColor: Color = contentColorFor(color),
    tonalElevation: Dp = 0.dp,
    shadowElevation: Dp = 0.dp,
    border: BorderStroke? = null,
    content: @Composable () -> Unit
)`,
  },
  Image: {
    symbol: 'Image',
    fqn: 'androidx.compose.foundation.Image',
    kind: 'Composable',
    summary: 'A composable that lays out and draws a given Painter (e.g. painterResource).',
    signature: `@Composable
fun Image(
    painter: Painter,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    alignment: Alignment = Alignment.Center,
    contentScale: ContentScale = ContentScale.Fit,
    alpha: Float = DefaultAlpha,
    colorFilter: ColorFilter? = null
)`,
  },
  Icon: {
    symbol: 'Icon',
    fqn: 'androidx.compose.material3.Icon',
    kind: 'Composable',
    summary: 'Material 3 icon component drawing an ImageVector (e.g. Icons.Default.Add) or Painter.',
    signature: `@Composable
fun Icon(
    imageVector: ImageVector,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current
)`,
  },
  LazyColumn: {
    symbol: 'LazyColumn',
    fqn: 'androidx.compose.foundation.lazy.LazyColumn',
    kind: 'Composable',
    summary: 'Vertically scrolling list that only composes and lays out currently visible items.',
    signature: `@Composable
fun LazyColumn(
    modifier: Modifier = Modifier,
    state: LazyListState = rememberLazyListState(),
    contentPadding: PaddingValues = PaddingValues(0.dp),
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    horizontalAlignment: Alignment.Horizontal = Alignment.Start,
    content: LazyListScope.() -> Unit
)`,
  },
  HorizontalPager: {
    symbol: 'HorizontalPager',
    fqn: 'androidx.compose.foundation.pager.HorizontalPager',
    kind: 'Composable',
    experimental: 'ExperimentalFoundationApi',
    summary: 'A horizontally scrollable pager layout (like ViewPager2 in Compose).',
    signature: `@Composable
fun HorizontalPager(
    state: PagerState,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(0.dp),
    pageSpacing: Dp = 0.dp,
    pageContent: @Composable PagerScope.(page: Int) -> Unit
)`,
  },
  Modifier: {
    symbol: 'Modifier',
    fqn: 'androidx.compose.ui.Modifier',
    kind: 'Modifier',
    summary: 'An ordered, immutable collection of modifier elements that decorate or add behavior to Compose UI elements.',
    signature: `interface Modifier {
    companion object : Modifier
    // Common extensions:
    // .fillMaxSize(), .fillMaxWidth(), .padding(16.dp), .size(56.dp),
    // .background(Color.Blue), .clip(RoundedCornerShape(12.dp)), .clickable { }
}`,
  },
  Color: {
    symbol: 'Color',
    fqn: 'androidx.compose.ui.graphics.Color',
    kind: 'Class',
    summary: 'Compose immutable color value (ARGB). Supports Color(0xFF...), Color.Blue, Color.Red, Color.White, etc.',
    signature: `@Immutable
value class Color(val value: ULong) {
    companion object {
        val Black: Color
        val DarkGray: Color
        val Gray: Color
        val LightGray: Color
        val White: Color
        val Red: Color
        val Green: Color
        val Blue: Color
        val Yellow: Color
        val Cyan: Color
        val Magenta: Color
        val Transparent: Color
        val Unspecified: Color
    }
}`,
  },
};

export function renderComposeStubFile(doc: ComposeApiDoc): string {
  const pkg = doc.fqn.slice(0, doc.fqn.lastIndexOf('.'));
  const lines = [
    `// Read-only Compose API Reference Stub (Shahrzad Compose)`,
    `package ${pkg}`,
    ``,
    `/**`,
    ` * ${doc.summary}`,
  ];
  if (doc.experimental) {
    lines.push(` *`);
    lines.push(` * @Experimental: @OptIn(${doc.experimental}::class) may be required.`);
  }
  if (doc.params && doc.params.length > 0) {
    lines.push(` *`);
    for (const p of doc.params) {
      lines.push(` * @param ${p.name} ${p.desc}`);
    }
  }
  lines.push(` */`);
  lines.push(doc.signature);
  lines.push('');
  return lines.join('\n');
}

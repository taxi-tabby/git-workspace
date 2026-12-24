// What the pane and the row above the chat box are built from: the column grid, cards,
// one-line texts, icons, icon buttons and pressable rows. Pure: no `$`.
//
// Three rules keep lines straight on every surface:
// - one line of text is ONE Text, which cuts itself short instead of wrapping letter by letter
// - an indent is an empty cell of fixed width, never padding, whose size may follow the font
// - what appears on hover has a slot that is always there, in the middle of a row, so the
//   columns at its right edge never move
import type { ElementTable, RenderChildren, TextProps, UiPressArgument } from 'claude-code'

import type { Picture } from './charts'
import { ICONS, SWITCH } from './icons'
import type { IconName } from './icons'

type Desktop = ElementTable<'desktop'>
export type Els = Pick<Desktop, 'Box' | 'Text' | 'Button' | 'Link'> &
  Partial<Pick<Desktop, 'Svg' | 'Input' | 'Markdown'>> &
  Partial<Pick<ElementTable<'terminal'>, 'Raster'>>

/** Where a tree is drawn. */
export type Place = {
  surface: string
  /** columns to draw in */
  width: number
  /** the engine knows text sizes and weights and spacing steps; older ones refuse the tree */
  isRich: boolean
}

export type Press = (press: UiPressArgument) => unknown
export type Tone = 'quiet' | 'sync' | 'warn' | 'bad'

const HOVER = 'rgba(127, 127, 127, 0.14)'
const CARD = 'rgba(127, 127, 127, 0.08)'
const CLEAR = 'rgba(127, 127, 127, 0)'

/** A tone's text color, and the tint a pill of it is drawn on. */
const TONES: Record<Tone, { text: TextProps['color']; fill: string; edge: string }> = {
  quiet: { text: 'subtle', fill: 'rgba(127, 127, 127, 0.10)', edge: 'rgba(127, 127, 127, 0.22)' },
  sync: { text: 'suggestion', fill: 'rgba(51, 140, 237, 0.13)', edge: 'rgba(51, 140, 237, 0.34)' },
  warn: { text: 'warning', fill: 'rgba(210, 142, 5, 0.13)', edge: 'rgba(210, 142, 5, 0.36)' },
  bad: { text: 'error', fill: 'rgba(235, 98, 99, 0.13)', edge: 'rgba(235, 98, 99, 0.36)' },
}

/** The icon's column, and the chevron's. A row's name starts after both. */
export const ICON_W = 3
export const FOLD_W = 3

// whether this engine draws a Button around boxes and pictures; asked once, since an engine
// that doesn't refuses the element when it is made
let takesCards: boolean | undefined

const asksForCards = ({ Box, Text, Button }: Els): boolean => {
  if (takesCards === undefined) {
    try {
      const probe = (
        <Button key="probe" label="probe" plain onPress={() => undefined}>
          <Box>
            <Text>probe</Text>
          </Box>
        </Button>
      )
      takesCards = Boolean(probe)
    } catch {
      takesCards = false
    }
  }
  return takesCards
}

export const kit = (els: Els, place: Place) => {
  const { Box, Text, Button } = els
  const isDesktop = place.surface === 'desktop'
  const isTerminal = place.surface === 'terminal'
  // decided by surface, not by what the table holds: it is completed to every element's
  // name, so a surface without one may still hand out an element that draws nothing
  const Svg = isDesktop || place.surface === 'vscode' ? els.Svg : undefined
  const Raster = isTerminal ? els.Raster : undefined
  const Markdown = isDesktop ? els.Markdown : undefined
  const hasCards = isDesktop && asksForCards(els)

  const rt = (props: Pick<TextProps, 'size' | 'weight' | 'tabular' | 'mono'>) => (place.isRich ? props : {})
  // the terminal counts in whole rows, where a step would come to none
  const sp = (step: 'xs' | 'sm' | 'md' | 'lg', cells: number) => (place.isRich && !isTerminal ? step : cells)
  const hoverRow = isDesktop ? { hover: { backgroundColor: HOVER } } : {}

  const gutter = (cells: number) => (cells > 0 ? <Box width={cells} flexShrink={0} /> : null)

  /** One line of text that takes the room left in its row. */
  const line = (children: RenderChildren, props: Partial<TextProps> = {}) => (
    <Box flexGrow={1} flexShrink={1} minWidth={0}>
      <Text wrap="truncate-end" {...props}>
        {children}
      </Text>
    </Box>
  )

  /** A fixed-width cell whose text ends at its right edge, so a column of them lines up. */
  const cell = (width: number, children: RenderChildren) => (
    <Box width={width} flexShrink={0} flexDirection="row" justifyContent="flex-end">
      {children}
    </Box>
  )

  const caption = (children: RenderChildren, props: Partial<TextProps> & { key?: string } = {}) => (
    <Text {...rt({ size: 'caption', tabular: true })} dimColor wrap="truncate-end" {...props}>
      {children}
    </Text>
  )

  const picture = (p: Picture, alt: string) => (Svg ? <Svg source={p.source} alt={alt} width={p.width} height={p.height} /> : null)

  const icon = (name: IconName, alt: string, color: TextProps['color'] = 'subtle', width = ICON_W) => (
    <Box width={Svg ? width : Math.min(width, 2)} flexShrink={0} flexDirection="row" alignItems="center">
      {Svg ? <Svg source={ICONS[name].source} alt={alt} width={15} height={15} /> : <Text color={color}>{ICONS[name].glyph}</Text>}
    </Box>
  )

  /** A section's name, and what sums it up at the right. */
  const heading = (label: string, right?: RenderChildren) => (
    <Box flexDirection="row" alignItems="center" gap={sp('sm', 1)}>
      {line(label, rt({ size: 'footnote', weight: 'semibold' }))}
      {right ? (
        <Box flexShrink={0} flexDirection="row" alignItems="center" gap={sp('sm', 1)}>
          {right}
        </Box>
      ) : null}
    </Box>
  )

  /**
   * A card. The terminal draws no frame, where one would cost two rows: a blank row between
   * groups does the same.
   */
  const frame = isTerminal
    ? {}
    : { borderStyle: 'round', borderDimColor: true, paddingX: sp('md', 1), paddingY: sp('sm', 0), ...(isDesktop ? { backgroundColor: CARD } : {}) }
  // what stands between cards without a frame of its own, its text in line with theirs
  const bare = isTerminal
    ? {}
    : { borderStyle: 'round', borderColor: CLEAR, paddingX: sp('md', 1), ...(isDesktop ? {} : { borderDimColor: true }) }
  const card = (key: string, children: RenderChildren, gap: 'xs' | 'sm' | 'md' = 'sm') => (
    <Box key={key} flexDirection="column" gap={sp(gap, 0)} {...frame}>
      {children}
    </Box>
  )

  /** A state in a word or two, on a tint of its color. */
  const pill = (key: string, text: string, tone: Tone) =>
    isDesktop ? (
      <Box key={key} flexShrink={0} borderStyle="round" borderColor={TONES[tone].edge} backgroundColor={TONES[tone].fill} paddingX={sp('sm', 1)}>
        <Text {...rt({ size: 'caption', weight: 'medium', tabular: true })} color={TONES[tone].text}>
          {text}
        </Text>
      </Box>
    ) : (
      <Box key={key} flexShrink={0}>
        <Text color={TONES[tone].text}>{text}</Text>
      </Box>
    )

  /** A small control that is only its icon, where the surface can draw one; else a labelled Button. */
  const iconButton = (key: string, label: string, name: IconName, onPress: Press, hotkey?: string) =>
    hasCards && Svg ? (
      <Button key={key} label={label} plain onPress={press => onPress(press)}>
        <Box key={`${key}:face`} borderStyle="round" borderColor={CLEAR} paddingX={sp('sm', 1)} paddingY={sp('xs', 0)} hover={{ backgroundColor: HOVER }}>
          <Svg source={ICONS[name].source} alt={label} width={16} height={16} />
        </Box>
      </Button>
    ) : (
      <Button key={key} label={label} variant="secondary" {...(hotkey ? { hotkey } : {})} onPress={press => onPress(press)} />
    )

  /** An on/off setting: a switch where the surface can draw one, else a Button that says which. */
  const toggle = (key: string, label: string, isOn: boolean, words: { on: string; off: string }, onPress: Press) =>
    hasCards && Svg ? (
      <Button key={key} label={`${label}: ${isOn ? words.on : words.off}`} plain onPress={press => onPress(press)}>
        <Svg source={isOn ? SWITCH.on : SWITCH.off} alt={isOn ? words.on : words.off} width={32} height={18} />
      </Button>
    ) : (
      <Button key={key} label={isOn ? words.on : words.off} variant={isOn ? 'primary' : 'secondary'} onPress={press => onPress(press)} />
    )

  /**
   * Controls that show while the pointer is on their row, in a slot that keeps its width.
   * Only the desktop has a pointer to show them to.
   */
  const onHover = (key: string, controls: readonly { id: string; label: string; icon: IconName; href: string; onPress: Press }[]) => {
    if (!isDesktop || (!hasCards && !Markdown)) return null
    return (
      <Box width={controls.length * 3} flexShrink={0} flexDirection="row" justifyContent="flex-end">
        <Box display="none" flexDirection="row" alignItems="center" hover={{ display: 'flex' }}>
          {hasCards && Svg
            ? controls.map(c => (
                <Button key={`${c.id}:${key}`} label={c.label} plain onPress={press => c.onPress(press)}>
                  <Box paddingX={sp('xs', 0)}>
                    <Svg source={ICONS[c.icon].source} alt={c.label} width={14} height={14} />
                  </Box>
                </Button>
              ))
            : Markdown
              ? controls.map(c => (
                  <Markdown key={`${c.id}:${key}`} text={`[${ICONS[c.icon].glyph}](${c.href}) `} onLinkPress={(_, press) => c.onPress(press)} />
                ))
              : null}
        </Box>
      </Box>
    )
  }

  return { ...els, Svg, Raster, Markdown, isDesktop, isTerminal, hasCards, rt, sp, hoverRow, gutter, line, cell, caption, picture, icon, heading, card, frame, bare, pill, iconButton, toggle, onHover }
}

export type Kit = ReturnType<typeof kit>

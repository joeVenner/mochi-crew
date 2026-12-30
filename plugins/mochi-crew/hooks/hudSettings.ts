import type { HudTab, SceneSetting } from '../types'

/** The HUD's tabs in order; each one's number key is its place in the list. */
export const HUD_TABS: readonly HudTab[] = ['now', 'stats', 'files', 'mochi', 'net', 'scratch', 'news']
export const DEFAULT_TAB: HudTab = 'now'

export const isHudTab = (value: unknown): value is HudTab => (HUD_TABS as readonly unknown[]).includes(value)

/** How the scene is shown, in the order `v` steps through: sized to the pane, always small, hidden. */
export const SCENE_SETTINGS: readonly SceneSetting[] = ['auto', 'small', 'off']
export const DEFAULT_SCENE: SceneSetting = 'auto'

export const isSceneSetting = (value: unknown): value is SceneSetting => (SCENE_SETTINGS as readonly unknown[]).includes(value)

export const nextSceneSetting = (current: SceneSetting): SceneSetting =>
  SCENE_SETTINGS[(SCENE_SETTINGS.indexOf(current) + 1) % SCENE_SETTINGS.length] ?? DEFAULT_SCENE

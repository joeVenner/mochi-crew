import { isInside, relativeTo, safeText } from './fileTree'

/** Changed files looked at on disk per turn; of more, only the newly changed are told. */
export const MAX_STAMPED = 200

/** The project as git and the disk had it at one moment. */
export type WorkState = {
  /** The commit checked out, absent before the first one. */
  readonly head?: string
  /** Every uncommitted file with its size and time, so a second change to it shows. */
  readonly stamps: Readonly<Record<string, string>>
}

/** The same before and after a commit, which changes git's mark but not the file; undefined is a file that is gone. */
export const stampOf = (stat: { readonly size: number; readonly mtimeMs: number } | undefined): string =>
  stat === undefined ? 'gone' : `${stat.size}:${stat.mtimeMs}`

/** The stamp of a file past MAX_STAMPED, which is not looked at. */
export const UNSEEN = 'unseen'

/** The files of `git log --name-only -z`, each once. */
export const parseCommitted = (output: string): readonly string[] =>
  [...new Set(output.split('\0').map(name => name.replace(/^\n+/, '')).filter(name => name !== ''))]

/**
 * What changed between two moments. A file already uncommitted at the start counts only if its
 * size or time moved, so committing earlier work is not a change to it; `after` must have looked
 * at those files again. `committed` is what commits made in between touched.
 */
export const changedBetween = (before: WorkState, after: WorkState, committed: readonly string[]): readonly string[] => {
  const uncommitted = Object.keys(after.stamps).filter(path => before.stamps[path] !== after.stamps[path])
  return [...new Set([...uncommitted, ...committed.filter(path => before.stamps[path] === undefined)])]
}

/** Files under the project by their path in it, in either spelling of its root; others stay as they are. */
export const projectPaths = (roots: readonly string[], files: readonly string[]): readonly string[] =>
  [...new Set(files.map(file => {
    const root = roots.find(candidate => isInside(candidate, file))
    return (root === undefined ? undefined : relativeTo(root, file)) ?? file
  }))]

/** File names for one line, as many as fit in `room`; the rest are counted. */
export const namesIn = (files: readonly string[], room: number): string => {
  const names = files.map(file => safeText(file.split(/[\\/]/).pop() ?? file))
  for (let count = names.length; count > 0; count -= 1) {
    const left = names.length - count
    const text = `${names.slice(0, count).join(', ')}${left === 0 ? '' : ` and ${left} more`}`
    if (text.length <= room) return text
  }
  return ''
}

/** Hides what follows a word for a secret in plain speech (`the password is …`), which patterns for keys do not know. */
export const maskSpoken = (text: string): string =>
  text.replace(/\b(pass(?:word|phrase|code)?|secret|token|pin|(?:api|access) key)(\s*(?:\bis\b|[:=])\s*|\s+(?=\S*\d))\S+/gi, '$1$2•••')

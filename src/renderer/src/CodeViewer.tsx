// A file's text, read only: highlighted for its language, numbered, and
// searchable with ⌘F. CodeMirror draws only what is on screen, so large files
// stay quick.

import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers
} from '@codemirror/view'
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { tags } from '@lezer/highlight'
import { useEffect, useRef } from 'react'

/** The app's tokens, so code reads like the rest of the window, light or dark. */
const look = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--card)', color: 'var(--ink)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-gutters': {
    backgroundColor: 'var(--card)',
    color: 'var(--idle)',
    borderRight: '1px solid var(--hair)'
  },
  '.cm-activeLine': { backgroundColor: 'var(--track)' },
  '.cm-content': { caretColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-searchMatch': { backgroundColor: 'var(--need-soft)', outline: '1px solid var(--need)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--need)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--track)' },
  '.cm-panels': { backgroundColor: 'var(--side)', color: 'var(--ink)', borderColor: 'var(--hair)' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontSize: '12px' }
})

/** Few colours, on purpose: keywords, strings, comments and names stand apart, the rest is ink. */
const colours = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--code-string)' },
  { tag: [tags.comment, tags.meta], color: 'var(--idle)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  {
    tag: [tags.function(tags.variableName), tags.definition(tags.variableName), tags.typeName],
    color: 'var(--code-name)'
  },
  { tag: tags.heading, fontWeight: '600' },
  { tag: tags.link, textDecoration: 'underline' }
])

/** The language of a file, from its name. Loaded on demand. */
async function languageOf(path: string): Promise<Extension> {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const found = LanguageDescription.matchFilename(languages, name)
  if (!found) return []
  try {
    return await found.load()
  } catch {
    return []
  }
}

export function CodeViewer({
  text,
  path,
  line,
  onLineShown
}: {
  text: string
  path: string
  /** A line to bring into view, once. */
  line?: number
  onLineShown?: () => void
}): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const language = useRef(new Compartment())

  // One editor per file shown; the text is swapped in place when the file changes on disk.
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          highlightSpecialChars(),
          drawSelection(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of(searchKeymap),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          // Read only, but focusable: ⌘F and the arrow keys work in it.
          EditorView.contentAttributes.of({ tabindex: '0', 'data-testid': 'code-text' }),
          syntaxHighlighting(colours),
          language.current.of([]),
          look
        ]
      })
    })
    view.current = editor
    let current = true
    void languageOf(path).then((extension) => {
      if (current) editor.dispatch({ effects: language.current.reconfigure(extension) })
    })
    return () => {
      current = false
      editor.destroy()
      view.current = undefined
    }
    // The text is set below, without a new editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  useEffect(() => {
    const editor = view.current
    if (!editor || editor.state.doc.toString() === text) return
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } })
  }, [text])

  useEffect(() => {
    const editor = view.current
    if (!editor || !line) return
    const target = editor.state.doc.line(Math.min(Math.max(line, 1), editor.state.doc.lines))
    editor.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, { y: 'center' })
    })
    onLineShown?.()
  }, [line, path, onLineShown])

  return <div ref={host} className="h-full min-h-0" data-testid="code-viewer" data-path={path} />
}

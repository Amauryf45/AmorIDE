import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** The text of a piece of the Markdown tree, for a code block's button. */
function textOf(node: unknown): string {
  const n = node as { type?: string; value?: string; children?: unknown[] } | undefined
  if (!n) return ''
  if (n.type === 'text') return n.value ?? ''
  return (n.children ?? []).map(textOf).join('')
}

/** A web address, or a link inside the page: left to the browser and the main process. */
const OUTSIDE = /^(https?:|mailto:|#)/i

/**
 * Markdown, written by Claude or read from a file. Raw HTML in it is not
 * rendered. Web links leave the app: the main process opens them in the
 * browser. A Markdown file shown in the viewer also passes `openFile` and
 * `imageUrl`, so its relative links open in the viewer and its images show.
 */
export function Prose({
  text,
  openFile,
  imageUrl,
  inlineCode,
  codeBlockAction
}: {
  text: string
  /** A relative link was clicked, with its target as written. */
  openFile?: (target: string) => void
  /** Where to load a relative image from. */
  imageUrl?: (src: string) => string
  /** Inline code that may name a file: what to show instead, a link when it is one. */
  inlineCode?: (code: string) => React.ReactNode
  /** Something to put on a code block, given its text and language (a "Send to terminal" button). */
  codeBlockAction?: (code: string, language: string | undefined) => React.ReactNode
}): React.JSX.Element {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            openFile && href && !OUTSIDE.test(href) ? (
              <a
                href={href}
                onClick={(event) => {
                  event.preventDefault()
                  openFile(decodeURI(href))
                }}
              >
                {children}
              </a>
            ) : (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ),
          img: ({ src, alt }) => {
            const source = typeof src === 'string' ? src : ''
            // Only images next to the file: nothing is loaded from the web.
            if (!imageUrl || !source || /^[a-z]+:/i.test(source)) return <span>{alt}</span>
            return <img src={imageUrl(decodeURI(source))} alt={alt ?? ''} />
          },
          code: ({ className, children, node }) => {
            const text = String(children)
            const inline =
              !className &&
              !text.includes('\n') &&
              node?.position?.start.line === node?.position?.end.line
            if (inlineCode && inline) return <code>{inlineCode(text)}</code>
            return <code className={className}>{children}</code>
          },
          pre: ({ children, node }) => {
            const code = (node?.children ?? [])[0] as
              { properties?: { className?: unknown } } | undefined
            const classes = code?.properties?.className
            const language = Array.isArray(classes)
              ? String(classes.find((c) => String(c).startsWith('language-')) ?? '').slice(9) ||
                undefined
              : undefined
            const action = codeBlockAction?.(textOf(code).replace(/\n$/, ''), language)
            if (!action) return <pre>{children}</pre>
            return (
              <div className="code-block relative">
                <pre>{children}</pre>
                <div className="absolute right-2 top-2">{action}</div>
              </div>
            )
          },
          table: ({ children }) => (
            <div className="table-scroll">
              <table>{children}</table>
            </div>
          )
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}

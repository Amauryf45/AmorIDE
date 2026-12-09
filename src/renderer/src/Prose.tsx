import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Markdown written by Claude. Raw HTML in it is not rendered. */
export function Prose({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Links leave the app: the main process opens web links in the browser.
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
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

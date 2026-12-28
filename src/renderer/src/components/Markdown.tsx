import { lexer, type Token, type Tokens } from 'marked'
import { memo, type ReactNode } from 'react'

/**
 * Shows what an Agent wrote, as formatted text. An Agent may repeat what it read elsewhere, so only the elements made here are
 * drawn: HTML stays the text it is, a picture becomes a link, and a link opens in the browser after a press. So nothing in it is
 * run, and nothing is loaded.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="markdown">{drawn(text)}</div>
})

function drawn(text: string): ReactNode {
  try {
    return all(lexer(text))
  } catch {
    // Such as thousands of quotes within each other.
    return <p>{text}</p>
  }
}

const all = (tokens: Token[] | undefined): ReactNode => tokens?.map((token, index) => one(token as Tokens.Generic, index))

const Link = ({ href, children }: { href: string; children: ReactNode }) =>
  /^https?:\/\//i.test(href)
    ? <a href={href} title={href} onClick={(event) => { event.preventDefault(); window.higgsflow.openLink(href) }}>{children}</a>
    : children

function one(token: Tokens.Generic, key: number): ReactNode {
  const { type, text, tokens } = token
  if (type === 'space' || type === 'def') return null
  if (type === 'heading') return <h3 key={key}>{all(tokens)}</h3>
  if (type === 'paragraph') return <p key={key}>{all(tokens)}</p>
  if (type === 'blockquote') return <blockquote key={key}>{all(tokens)}</blockquote>
  if (type === 'code') return <pre key={key}><code>{text}</code></pre>
  if (type === 'hr') return <hr key={key} />
  if (type === 'list') {
    const items = (token as Tokens.List).items.map((item, index) => <li key={index} className={item.task ? 'task' : undefined}>{all(item.tokens)}</li>)
    return token.ordered ? <ol key={key} start={Number(token.start) || 1}>{items}</ol> : <ul key={key}>{items}</ul>
  }
  if (type === 'table') {
    const { header, rows } = token as Tokens.Table
    return (
      <table key={key}>
        <thead><tr>{header.map((cell, index) => <th key={index}>{all(cell.tokens)}</th>)}</tr></thead>
        <tbody>{rows.map((row, line) => <tr key={line}>{row.map((cell, index) => <td key={index}>{all(cell.tokens)}</td>)}</tr>)}</tbody>
      </table>
    )
  }
  if (type === 'strong') return <strong key={key}>{all(tokens)}</strong>
  if (type === 'em') return <em key={key}>{all(tokens)}</em>
  if (type === 'del') return <del key={key}>{all(tokens)}</del>
  if (type === 'codespan') return <code key={key}>{text}</code>
  if (type === 'br' || /^<br\s*\/?>$/i.test(token.raw)) return <br key={key} />
  if (type === 'checkbox') return token.checked ? '☑ ' : '☐ '
  if (type === 'link') return <Link key={key} href={String(token.href)}>{all(tokens)}</Link>
  if (type === 'image') return <Link key={key} href={String(token.href)}>{text || String(token.href)}</Link>
  if (type === 'text' && tokens) return <span key={key}>{all(tokens)}</span>
  // HTML too, exactly as it was written.
  return type === 'text' || type === 'escape' ? text : token.raw
}

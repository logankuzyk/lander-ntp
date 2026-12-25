import source from '../../../PRIVACY.md?raw'
import { escapeHtml } from './html.js'

/** The address GitHub gives a heading too, so that the links within the policy work in both places. */
const anchorOf = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replaceAll(' ', '-')

const inline = (text: string) =>
  escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\][]+)\]\(((?:https:\/\/|mailto:|#)[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

/** The Markdown that `PRIVACY.md` uses, and no more: a test finds what is left as it was. */
export function renderPolicy(markdown: string): string {
  return markdown
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const heading = block.match(/^(#{1,3}) (.+)$/)
      if (heading) {
        const [, { length: level } = '', text = ''] = heading
        return `<h${level} id="${escapeHtml(anchorOf(text))}">${inline(text)}</h${level}>`
      }
      if (block.startsWith('- ')) {
        const items = block.split(/^- /m).slice(1)
        return `<ul>${items.map((item) => `<li>${inline(item.trim())}</li>`).join('')}</ul>`
      }
      const quiet = block.match(/^_(.+)_$/)
      return quiet ? `<p class="quiet">${inline(quiet[1] ?? '')}</p>` : `<p>${inline(block)}</p>`
    })
    .join('\n')
}

export const policy = renderPolicy(source)

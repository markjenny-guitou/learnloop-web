import { splitText } from './learning'

/** Paragraph/code/table blocks retain their original text; headings are metadata. */
export function splitStructuredText(text: string, max = 1200): Array<{ text: string; heading?: string }> {
  const blocks: string[] = []; let block: string[] = []; let fence = false
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (!fence && /^#{1,6}\s/.test(line) && block.length) { blocks.push(block.join('\n')); block = [] }
    if (!fence && !line.trim()) { if (block.length) blocks.push(block.join('\n')); block = [] }
    else block.push(line)
  }
  if (block.length) blocks.push(block.join('\n'))
  const pieces: Array<{ text: string; heading?: string }> = []
  let heading: string | undefined, pending = ''
  const flush = () => { if (pending.trim()) pieces.push({ text: pending.trim(), heading }); pending = '' }
  for (const raw of blocks) {
    if (/^#{1,6}\s/.test(raw)) { flush(); heading = raw.split('\n')[0]!.replace(/^#+\s*/, '') }
    if (raw.length > max) {
      flush()
      // A moderate table or code block stays intact; oversized blocks use bounded windows.
      const intact = (raw.includes('|') || /^\s*(```|~~~)/.test(raw)) && raw.length <= 2800
      for (const part of intact ? [raw] : splitText(raw, max, 160)) pieces.push({ text: part, heading })
    } else {
      if (pending.length + raw.length + 2 > max) flush()
      pending += `${pending ? '\n\n' : ''}${raw}`
    }
  }
  flush(); return pieces
}

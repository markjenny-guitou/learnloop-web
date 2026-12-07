import type { Chunk, Material } from '../../shared/types'
import { uid } from '../../shared/learning'
import { splitStructuredText } from '../../shared/structured-text'
import { db } from './database'

export async function importMaterial(file: File, courseId: string, report: (text: string) => void) {
  if (!/\.(pdf|md|txt)$/i.test(file.name)) throw new Error('暂时支持 PDF、Markdown 和 TXT 文件。')
  if (file.size > 20 * 1024 * 1024) throw new Error('单个文件请控制在 20 MB 以内。')
  report('正在解析资料…')
  let pages: string[] = []
  if (/\.pdf$/i.test(file.name)) {
    const pdfjs = await import('pdfjs-dist')
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
    try {
      if (pdf.numPages > 150) throw new Error('首版支持 150 页以内的 PDF，请拆分后导入。')
      for (let i = 1; i <= pdf.numPages; i++) {
        report(`正在解析第 ${i} / ${pdf.numPages} 页…`)
        const page = await pdf.getPage(i)
        const content = await page.getTextContent()
        pages.push(content.items.map(item => 'str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '').join(''))
      }
    } finally { await pdf.destroy() }
  } else {
    const text = await file.text()
    if (text.includes('\u0000') || (text.match(/\uFFFD/g)?.length ?? 0) > 10) throw new Error('请将文本文件保存为 UTF-8 编码后重试。')
    pages = [text]
  }
  if (!pages.some(page => page.trim())) {
    throw new Error(/\.pdf$/i.test(file.name) ? 'PDF 中没有可读取的文字。扫描件请先转换为文本型 PDF。' : '文件内容为空，请补充文字后重试。')
  }
  const id = uid()
  const chunks: Chunk[] = pages.flatMap((text, page) => splitStructuredText(text).map((part, order) => ({ id: uid(), documentId: id, courseId, ...part, page: page + 1, order })))
  if (chunks.length > 1500) throw new Error('资料内容较多，请拆分后再导入。')
  const material: Material = { id, courseId, name: file.name, type: file.name.split('.').pop()!.toUpperCase(), size: file.size, createdAt: new Date().toISOString(), pages: pages.length, chunkCount: chunks.length, indexed: false }
  report('正在保存本地索引…')
  await db.transaction('rw', [db.materials, db.chunks], async () => { await db.materials.add(material); await db.chunks.bulkAdd(chunks) })
  return material
}

export async function indexMaterial(material: Material, model: string, report: (text: string) => void) {
  const chunks = await db.chunks.where('documentId').equals(material.id).toArray()
  for (let i = 0; i < chunks.length; i += 8) {
    report(`正在建立语义索引 ${Math.min(i + 8, chunks.length)} / ${chunks.length}…`)
    const batch = chunks.slice(i, i + 8)
    const result = await $fetch<{ embeddings: number[][] }>('/api/ai/embeddings', { method: 'POST', body: { texts: batch.map(c => c.text) } })
    await db.chunks.bulkPut(batch.map((chunk, index) => ({ ...chunk, vector: result.embeddings[index], embeddingModel: model })))
  }
  await db.materials.update(material.id, { indexed: true })
}

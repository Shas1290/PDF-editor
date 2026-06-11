import { useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  BadgeCheck,
  Download,
  FileArchive,
  FileImage,
  Files,
  FileText,
  Layers,
  LoaderCircle,
  RefreshCw,
  RotateCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Stamp,
  UploadCloud,
  X,
  type LucideIcon,
} from 'lucide-react'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import workbenchImage from './assets/pdf-workbench.png'

type ToolId = 'merge' | 'extract' | 'rotate' | 'watermark' | 'images' | 'optimize'
type FileKind = 'pdf' | 'image'

type ToolDefinition = {
  id: ToolId
  title: string
  shortTitle: string
  description: string
  helper: string
  accept: string
  kind: FileKind
  minFiles: number
  maxFiles?: number
  icon: LucideIcon
  actionLabel: string
}

type SourceFile = {
  id: string
  file: File
  kind: FileKind
  size: number
  pageCount?: number
  dimensions?: string
  status: 'ready' | 'error'
  error?: string
}

type ProcessResult = {
  url: string
  filename: string
  bytes: number
  sourceBytes: number
  summary: string
}

const tools: ToolDefinition[] = [
  {
    id: 'merge',
    title: 'Merge PDFs',
    shortTitle: 'Merge',
    description: 'Combine multiple PDFs into one clean download, keeping the upload order.',
    helper: 'Add two or more PDF files. Drag them in the order you want before processing.',
    accept: 'application/pdf,.pdf',
    kind: 'pdf',
    minFiles: 2,
    icon: Layers,
    actionLabel: 'Merge PDFs',
  },
  {
    id: 'extract',
    title: 'Split or Extract Pages',
    shortTitle: 'Split',
    description: 'Pull only the pages you need from a PDF using simple ranges.',
    helper: 'Use ranges like 1-3, 5, 8-10. Leave it as all to copy every page.',
    accept: 'application/pdf,.pdf',
    kind: 'pdf',
    minFiles: 1,
    maxFiles: 1,
    icon: Scissors,
    actionLabel: 'Extract Pages',
  },
  {
    id: 'rotate',
    title: 'Rotate PDF Pages',
    shortTitle: 'Rotate',
    description: 'Turn selected pages by 90, 180, or 270 degrees.',
    helper: 'Use all for the full document, or ranges like 2-4, 7.',
    accept: 'application/pdf,.pdf',
    kind: 'pdf',
    minFiles: 1,
    maxFiles: 1,
    icon: RotateCw,
    actionLabel: 'Rotate Pages',
  },
  {
    id: 'watermark',
    title: 'Add Watermark',
    shortTitle: 'Watermark',
    description: 'Stamp every page with a diagonal text watermark.',
    helper: 'Great for drafts, approvals, and internal review copies.',
    accept: 'application/pdf,.pdf',
    kind: 'pdf',
    minFiles: 1,
    maxFiles: 1,
    icon: Stamp,
    actionLabel: 'Apply Watermark',
  },
  {
    id: 'images',
    title: 'Images to PDF',
    shortTitle: 'Images',
    description: 'Turn JPG and PNG files into a single A4 PDF.',
    helper: 'Upload one or more images. Each image becomes a fitted PDF page.',
    accept: 'image/png,image/jpeg,.png,.jpg,.jpeg',
    kind: 'image',
    minFiles: 1,
    icon: FileImage,
    actionLabel: 'Create PDF',
  },
  {
    id: 'optimize',
    title: 'Optimize PDF',
    shortTitle: 'Optimize',
    description: 'Re-save a PDF with object streams and lighter metadata.',
    helper: 'This can reduce structural overhead. Image-heavy PDFs may not shrink much.',
    accept: 'application/pdf,.pdf',
    kind: 'pdf',
    minFiles: 1,
    maxFiles: 1,
    icon: FileArchive,
    actionLabel: 'Optimize PDF',
  },
]

const rotationChoices = [90, 180, 270]
const a4 = { width: 595.28, height: 841.89 }
const bytesFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

function App() {
  const [activeToolId, setActiveToolId] = useState<ToolId>('merge')
  const [files, setFiles] = useState<SourceFile[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ProcessResult | null>(null)
  const [pageRange, setPageRange] = useState('1-3')
  const [rotateRange, setRotateRange] = useState('all')
  const [rotation, setRotation] = useState(90)
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL')
  const [watermarkOpacity, setWatermarkOpacity] = useState(18)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const resultUrlRef = useRef<string | null>(null)

  const activeTool = useMemo(
    () => tools.find((tool) => tool.id === activeToolId) ?? tools[0],
    [activeToolId],
  )

  const readyFiles = files.filter((item) => item.status === 'ready')
  const sourceBytes = readyFiles.reduce((sum, item) => sum + item.size, 0)
  const canProcess = readyFiles.length >= activeTool.minFiles && !isProcessing

  const switchTool = (toolId: ToolId) => {
    setActiveToolId(toolId)
    setFiles([])
    setError('')
    clearResult()
  }

  const clearResult = () => {
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current)
      resultUrlRef.current = null
    }
    setResult(null)
  }

  const publishResult = (bytes: Uint8Array, filename: string, summary: string) => {
    clearResult()
    const blobPart = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    const blob = new Blob([blobPart], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    resultUrlRef.current = url
    setResult({ url, filename, bytes: bytes.byteLength, sourceBytes, summary })
  }

  const handleFileList = async (list: FileList | File[]) => {
    const incoming = Array.from(list)
      .filter((file) => isAccepted(file, activeTool.kind))
      .slice(0, activeTool.maxFiles ?? undefined)

    setError('')
    clearResult()

    if (incoming.length === 0) {
      setFiles([])
      setError(`Add ${activeTool.kind === 'pdf' ? 'PDF' : 'JPG or PNG'} files to use this tool.`)
      return
    }

    const readFiles = await Promise.all(
      incoming.map((file) => buildSourceFile(file, activeTool.kind)),
    )
    setFiles(readFiles)
  }

  const processFiles = async () => {
    if (!canProcess) return

    setIsProcessing(true)
    setError('')
    clearResult()

    try {
      if (activeTool.id === 'merge') {
        const bytes = await mergePdfs(readyFiles)
        publishResult(bytes, 'merged-pdf.pdf', `${readyFiles.length} PDFs merged`)
      }

      if (activeTool.id === 'extract') {
        const source = readyFiles[0]
        const bytes = await extractPages(source, pageRange)
        publishResult(bytes, `${baseName(source.file.name)}-pages.pdf`, 'Selected pages extracted')
      }

      if (activeTool.id === 'rotate') {
        const source = readyFiles[0]
        const bytes = await rotatePages(source, rotateRange, rotation)
        publishResult(bytes, `${baseName(source.file.name)}-rotated.pdf`, `${rotation} degree rotation applied`)
      }

      if (activeTool.id === 'watermark') {
        const source = readyFiles[0]
        const bytes = await addWatermark(source, watermarkText, watermarkOpacity / 100)
        publishResult(bytes, `${baseName(source.file.name)}-watermarked.pdf`, 'Watermark added to every page')
      }

      if (activeTool.id === 'images') {
        const bytes = await imagesToPdf(readyFiles)
        publishResult(bytes, 'images-to-pdf.pdf', `${readyFiles.length} images converted`)
      }

      if (activeTool.id === 'optimize') {
        const source = readyFiles[0]
        const bytes = await optimizePdf(source)
        publishResult(bytes, `${baseName(source.file.name)}-optimized.pdf`, 'PDF re-saved with object streams')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong while processing the PDF.')
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar" aria-label="Primary">
        <a className="brand" href="#workspace" aria-label="LovePDF Studio home">
          <span className="brand-mark">
            <FileText size={20} aria-hidden="true" />
          </span>
          <span>LovePDF Studio</span>
        </a>
        <nav className="topnav" aria-label="PDF tool shortcuts">
          <a href="#tools">Tools</a>
          <a href="#workspace">Workspace</a>
          <a href="#privacy">Privacy</a>
        </nav>
        <button className="ghost-button" type="button" onClick={() => inputRef.current?.click()}>
          <UploadCloud size={18} aria-hidden="true" />
          Upload
        </button>
      </header>

      <main>
        <section className="workspace-hero" id="workspace">
          <div className="hero-copy">
            <div className="trust-row" aria-label="Processing notes">
              <span>
                <ShieldCheck size={16} aria-hidden="true" />
                Browser-only files
              </span>
              <span>
                <BadgeCheck size={16} aria-hidden="true" />
                Instant download
              </span>
            </div>
            <h1>Everyday PDF tools in one fast workspace.</h1>
            <p>
              Merge, split, rotate, watermark, optimize, and convert images to PDF without
              sending your documents to a server.
            </p>
            <div className="hero-actions">
              <button className="primary-button" type="button" onClick={() => inputRef.current?.click()}>
                <UploadCloud size={18} aria-hidden="true" />
                Choose files
              </button>
              <a className="text-link" href="#tools">
                Browse tools
                <ArrowDownToLine size={16} aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="hero-visual" aria-label="PDF workbench preview">
            <img src={workbenchImage} alt="Layered PDF document workbench preview" />
          </div>
        </section>

        <section className="tool-strip" id="tools" aria-label="Available PDF tools">
          {tools.map((tool) => {
            const Icon = tool.icon
            return (
              <button
                className={`tool-card ${tool.id === activeToolId ? 'is-active' : ''}`}
                key={tool.id}
                type="button"
                onClick={() => switchTool(tool.id)}
                aria-pressed={tool.id === activeToolId}
              >
                <span className="tool-icon">
                  <Icon size={22} aria-hidden="true" />
                </span>
                <span>
                  <strong>{tool.shortTitle}</strong>
                  <small>{tool.description}</small>
                </span>
              </button>
            )
          })}
        </section>

        <section className="processor-grid" aria-label={`${activeTool.title} workspace`}>
          <article className="processor-panel">
            <div className="panel-heading">
              <div>
                <span className="section-label">Selected tool</span>
                <h2>{activeTool.title}</h2>
                <p>{activeTool.helper}</p>
              </div>
              <activeTool.icon size={30} aria-hidden="true" />
            </div>

            <div
              className={`dropzone ${isDragging ? 'is-dragging' : ''}`}
              onDragEnter={(event) => {
                event.preventDefault()
                setIsDragging(true)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setIsDragging(false)
                void handleFileList(event.dataTransfer.files)
              }}
            >
              <input
                ref={inputRef}
                className="file-input"
                type="file"
                multiple={!activeTool.maxFiles || activeTool.maxFiles > 1}
                accept={activeTool.accept}
                onChange={(event) => {
                  if (event.currentTarget.files) {
                    void handleFileList(event.currentTarget.files)
                  }
                  event.currentTarget.value = ''
                }}
              />
              <UploadCloud size={34} aria-hidden="true" />
              <strong>Drop files here or choose from your device</strong>
              <span>
                {activeTool.kind === 'pdf'
                  ? 'PDF files only'
                  : 'JPG and PNG images only'}
              </span>
              <button className="secondary-button" type="button" onClick={() => inputRef.current?.click()}>
                <Files size={17} aria-hidden="true" />
                Select files
              </button>
            </div>

            {files.length > 0 && (
              <div className="file-list" aria-label="Selected files">
                {files.map((item, index) => (
                  <div className={`file-row ${item.status === 'error' ? 'has-error' : ''}`} key={item.id}>
                    <span className="file-index">{index + 1}</span>
                    <span className="file-icon">
                      {item.kind === 'pdf' ? (
                        <FileText size={18} aria-hidden="true" />
                      ) : (
                        <FileImage size={18} aria-hidden="true" />
                      )}
                    </span>
                    <span className="file-meta">
                      <strong>{item.file.name}</strong>
                      <small>
                        {formatBytes(item.size)}
                        {item.pageCount ? ` - ${item.pageCount} pages` : ''}
                        {item.dimensions ? ` - ${item.dimensions}` : ''}
                        {item.error ? ` - ${item.error}` : ''}
                      </small>
                    </span>
                    <button
                      className="icon-button"
                      type="button"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() => setFiles((current) => current.filter((file) => file.id !== item.id))}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </article>

          <aside className="settings-panel" aria-label="Tool settings and output">
            <div className="settings-block">
              <span className="section-label">Settings</span>
              {activeTool.id === 'extract' && (
                <label className="field">
                  <span>Page range</span>
                  <input
                    type="text"
                    value={pageRange}
                    onChange={(event) => setPageRange(event.target.value)}
                    placeholder="1-3, 5"
                  />
                </label>
              )}

              {activeTool.id === 'rotate' && (
                <>
                  <label className="field">
                    <span>Pages to rotate</span>
                    <input
                      type="text"
                      value={rotateRange}
                      onChange={(event) => setRotateRange(event.target.value)}
                      placeholder="all"
                    />
                  </label>
                  <div className="segmented" role="group" aria-label="Rotation degrees">
                    {rotationChoices.map((choice) => (
                      <button
                        className={choice === rotation ? 'is-selected' : ''}
                        key={choice}
                        type="button"
                        onClick={() => setRotation(choice)}
                      >
                        {choice}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {activeTool.id === 'watermark' && (
                <>
                  <label className="field">
                    <span>Watermark text</span>
                    <input
                      type="text"
                      value={watermarkText}
                      onChange={(event) => setWatermarkText(event.target.value)}
                      placeholder="CONFIDENTIAL"
                    />
                  </label>
                  <label className="field">
                    <span>Opacity {watermarkOpacity}%</span>
                    <input
                      type="range"
                      min="8"
                      max="35"
                      value={watermarkOpacity}
                      onChange={(event) => setWatermarkOpacity(Number(event.target.value))}
                    />
                  </label>
                </>
              )}

              {(activeTool.id === 'merge' || activeTool.id === 'images' || activeTool.id === 'optimize') && (
                <div className="quiet-note">
                  <Sparkles size={18} aria-hidden="true" />
                  <span>{activeTool.helper}</span>
                </div>
              )}
            </div>

            <button
              className="process-button"
              type="button"
              disabled={!canProcess}
              onClick={() => void processFiles()}
            >
              {isProcessing ? (
                <LoaderCircle className="spin" size={19} aria-hidden="true" />
              ) : (
                <RefreshCw size={18} aria-hidden="true" />
              )}
              {isProcessing ? 'Processing' : activeTool.actionLabel}
            </button>

            {error && <p className="error-message" role="alert">{error}</p>}

            <div className={`output-card ${result ? 'has-result' : ''}`}>
              {result ? (
                <>
                  <Download size={28} aria-hidden="true" />
                  <h3>{result.summary}</h3>
                  <p>
                    {formatBytes(result.sourceBytes)} in, {formatBytes(result.bytes)} out
                  </p>
                  <a className="download-button" href={result.url} download={result.filename}>
                    <Download size={18} aria-hidden="true" />
                    Download PDF
                  </a>
                </>
              ) : (
                <>
                  <FileText size={28} aria-hidden="true" />
                  <h3>Your finished PDF will appear here</h3>
                  <p>Choose files, adjust settings, and run the tool.</p>
                </>
              )}
            </div>
          </aside>
        </section>

        <section className="privacy-band" id="privacy" aria-label="Privacy and workflow notes">
          <div>
            <ShieldCheck size={24} aria-hidden="true" />
            <h2>Private by design</h2>
            <p>
              PDF processing runs in your browser using local memory. Refreshing the page clears
              selected files and generated download links.
            </p>
          </div>
          <div>
            <Files size={24} aria-hidden="true" />
            <h2>Built for common jobs</h2>
            <p>
              The workspace covers everyday file cleanups: combining PDFs, extracting pages,
              rotating scans, adding review stamps, and packaging images.
            </p>
          </div>
          <div>
            <Sparkles size={24} aria-hidden="true" />
            <h2>No account wall</h2>
            <p>
              The interface stays focused on the task at hand: upload, process, download, and move on.
            </p>
          </div>
        </section>
      </main>
    </div>
  )
}

async function buildSourceFile(file: File, kind: FileKind): Promise<SourceFile> {
  const base = {
    id: `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`,
    file,
    kind,
    size: file.size,
  }

  try {
    if (kind === 'pdf') {
      const pdf = await PDFDocument.load(await file.arrayBuffer(), {
        ignoreEncryption: true,
        updateMetadata: false,
      })
      return { ...base, pageCount: pdf.getPageCount(), status: 'ready' }
    }

    const dimensions = await readImageDimensions(file)
    return { ...base, dimensions, status: 'ready' }
  } catch {
    return { ...base, status: 'error', error: 'Could not read file' }
  }
}

async function mergePdfs(sources: SourceFile[]) {
  const output = await PDFDocument.create()

  for (const source of sources) {
    const pdf = await loadPdf(source.file)
    const copiedPages = await output.copyPages(pdf, pdf.getPageIndices())
    copiedPages.forEach((page) => output.addPage(page))
  }

  output.setTitle('Merged PDF')
  output.setProducer('LovePDF Studio')
  return output.save({ useObjectStreams: true })
}

async function extractPages(source: SourceFile, range: string) {
  const input = await loadPdf(source.file)
  const output = await PDFDocument.create()
  const pageIndexes = parsePageRanges(range, input.getPageCount())
  const copiedPages = await output.copyPages(input, pageIndexes)
  copiedPages.forEach((page) => output.addPage(page))
  output.setTitle(`${source.file.name} extracted pages`)
  output.setProducer('LovePDF Studio')
  return output.save({ useObjectStreams: true })
}

async function rotatePages(source: SourceFile, range: string, angle: number) {
  const pdf = await loadPdf(source.file)
  const pageIndexes = parsePageRanges(range, pdf.getPageCount())

  pageIndexes.forEach((index) => {
    const page = pdf.getPage(index)
    const currentAngle = page.getRotation().angle
    page.setRotation(degrees((currentAngle + angle) % 360))
  })

  pdf.setProducer('LovePDF Studio')
  return pdf.save({ useObjectStreams: true })
}

async function addWatermark(source: SourceFile, text: string, opacity: number) {
  const trimmedText = text.trim()
  if (!trimmedText) {
    throw new Error('Enter watermark text before processing.')
  }

  const pdf = await loadPdf(source.file)
  const font = await pdf.embedFont(StandardFonts.HelveticaBold)

  pdf.getPages().forEach((page) => {
    const { width, height } = page.getSize()
    const size = Math.min(64, Math.max(28, Math.min(width, height) / 8))
    const textWidth = font.widthOfTextAtSize(trimmedText, size)

    page.drawText(trimmedText, {
      x: width / 2 - textWidth / 2,
      y: height / 2 - size / 2,
      size,
      font,
      color: rgb(0.86, 0.08, 0.12),
      opacity,
      rotate: degrees(-28),
    })
  })

  pdf.setProducer('LovePDF Studio')
  return pdf.save({ useObjectStreams: true })
}

async function imagesToPdf(sources: SourceFile[]) {
  const pdf = await PDFDocument.create()
  const margin = 34

  for (const source of sources) {
    const bytes = await source.file.arrayBuffer()
    const image = isPng(source.file) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
    const page = pdf.addPage([a4.width, a4.height])
    const scale = Math.min(
      (a4.width - margin * 2) / image.width,
      (a4.height - margin * 2) / image.height,
    )
    const imageWidth = image.width * scale
    const imageHeight = image.height * scale

    page.drawImage(image, {
      x: (a4.width - imageWidth) / 2,
      y: (a4.height - imageHeight) / 2,
      width: imageWidth,
      height: imageHeight,
    })
  }

  pdf.setTitle('Images to PDF')
  pdf.setProducer('LovePDF Studio')
  return pdf.save({ useObjectStreams: true })
}

async function optimizePdf(source: SourceFile) {
  const pdf = await PDFDocument.load(await source.file.arrayBuffer(), {
    ignoreEncryption: true,
    updateMetadata: false,
  })

  pdf.setProducer('LovePDF Studio')
  return pdf.save({ useObjectStreams: true, objectsPerTick: 64 })
}

async function loadPdf(file: File) {
  return PDFDocument.load(await file.arrayBuffer(), {
    ignoreEncryption: true,
    updateMetadata: false,
  })
}

function parsePageRanges(value: string, pageCount: number) {
  const input = value.trim().toLowerCase()
  if (!input || input === 'all') {
    return Array.from({ length: pageCount }, (_, index) => index)
  }

  const indexes: number[] = []
  const seen = new Set<number>()

  input.split(',').forEach((part) => {
    const token = part.trim()
    if (!token) return
    const [startRaw, endRaw] = token.split('-').map((chunk) => Number(chunk.trim()))
    const start = startRaw
    const end = Number.isFinite(endRaw) ? endRaw : startRaw

    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error('Use page ranges like 1-3, 5, 8-10, or all.')
    }

    const first = Math.min(start, end)
    const last = Math.max(start, end)

    if (first < 1 || last > pageCount) {
      throw new Error(`Page range must be between 1 and ${pageCount}.`)
    }

    for (let page = first; page <= last; page += 1) {
      const index = page - 1
      if (!seen.has(index)) {
        seen.add(index)
        indexes.push(index)
      }
    }
  })

  if (indexes.length === 0) {
    throw new Error('Choose at least one page.')
  }

  return indexes
}

function readImageDimensions(file: File) {
  return new Promise<string>((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(`${img.naturalWidth}x${img.naturalHeight}`)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Image could not be read.'))
    }
    img.src = url
  })
}

function isAccepted(file: File, kind: FileKind) {
  if (kind === 'pdf') {
    return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  }

  return isPng(file) || isJpeg(file)
}

function isPng(file: File) {
  return file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')
}

function isJpeg(file: File) {
  const name = file.name.toLowerCase()
  return file.type === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg')
}

function baseName(name: string) {
  return name.replace(/\.[^/.]+$/, '')
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${bytesFormatter.format(bytes / 1024)} KB`
  return `${bytesFormatter.format(bytes / (1024 * 1024))} MB`
}

export default App

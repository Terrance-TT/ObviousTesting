'use client'

/**
 * OD-17 — the shared upload zone: a drag-and-drop drop area plus a
 * click-to-choose button, both feeding the one file input that posts to the
 * single shared uploadAction. Rendered by the front page (upload as the
 * primary action) and the /upload screen; the validator and the action wiring
 * are not forked — rejections land on /upload with the message inline.
 */
import { useRef, useState } from 'react'
import { uploadAction } from '../upload/actions'

export function UploadZone() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  function acceptFiles(files: FileList | null | undefined) {
    const file = files?.[0]
    if (file && inputRef.current) {
      // A drop's FileList is assignable to the input, so the shared server
      // action reads a dropped file exactly like a chosen one.
      inputRef.current.files = files
      setFileName(file.name)
    }
  }

  return (
    <form action={uploadAction} className="space-y-4">
      <div
        data-testid="upload-zone"
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          acceptFiles(event.dataTransfer.files)
        }}
        className={`rounded-lg border-2 border-dashed p-8 text-center transition-colors ${
          dragOver ? 'border-accent bg-accent/5' : 'border-stone-300 bg-white'
        }`}
      >
        <p className="text-sm text-stone-600" data-testid="upload-zone-hint">
          Drag your DragonPrep test export here
        </p>
        {fileName ? (
          <p className="mt-2 text-sm font-medium text-stone-800" data-testid="upload-file-name">
            {fileName}
          </p>
        ) : null}
        <div className="mt-4">
          <button
            type="button"
            data-testid="upload-choose"
            onClick={() => inputRef.current?.click()}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            Upload your test
          </button>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        name="file"
        accept=".json,application/json"
        data-testid="upload-file"
        onChange={(event) => setFileName(event.target.files?.[0]?.name ?? null)}
        className="sr-only"
      />
      <button
        type="submit"
        data-testid="upload-submit"
        className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
      >
        Upload and grade
      </button>
    </form>
  )
}

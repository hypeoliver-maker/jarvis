import { useCallback, useEffect, useState } from 'react'
import { platform } from '../../platform/index.js'

/**
 * Speech-to-text model install status, and (desktop only) triggering a download - for Settings > Voice input. `platform.stt.download`
 * is null in the browser build (no privileged process there to fetch huggingface.co): Settings shows the CLI command instead.
 */
export function useSttModel(modelId) {
  const [models, setModels] = useState(null) // null while the first check is in flight
  const [downloading, setDownloading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [downloadError, setDownloadError] = useState(null)

  const refresh = useCallback(async () => {
    try {
      setModels(await platform.stt.listModels())
    } catch {
      setModels([])
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const download = useCallback(async () => {
    if (!platform.stt.download || downloading) return
    setDownloading(true)
    setDownloadError(null)
    setProgress(null)
    try {
      const result = await platform.stt.download(modelId, setProgress)
      if (!result?.ok) setDownloadError(result?.error || 'Download failed.')
    } catch (e) {
      setDownloadError(e.message)
    } finally {
      setDownloading(false)
      setProgress(null)
      await refresh()
    }
  }, [modelId, downloading, refresh])

  const model = models?.find((m) => m.id === modelId) ?? null
  return { models, model, ready: model?.ready ?? null, downloading, progress, downloadError, canDownload: !!platform.stt.download, download, refresh }
}

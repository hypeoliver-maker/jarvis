import { Download, FlaskConical, Mic, Monitor, RefreshCw } from 'lucide-react'
import { REFRESH_OPTIONS } from '../../../core/config/settings.js'
import { LANGUAGE_OPTIONS, STT_MODELS } from '../../../core/config/stt.js'
import { formatDateTime } from '../../../core/lib/format.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useSttModel } from '../../hooks/useSttModel.js'
import { micSupported } from '../../services/stt/recorder.js'
import { Field, GhostButton, inputCls, Switch } from '../ui/Controls.jsx'
import Section from './Section.jsx'

function VoiceInputSection() {
  const { settings, update } = useSettings()
  const { enabled, modelId, language, maxRecordSeconds } = settings.stt
  const { model, ready, downloading, progress, downloadError, canDownload, download } = useSttModel(modelId)
  const supported = micSupported()

  const modelLine = !supported
    ? 'Voice input is not supported in this window.'
    : ready == null
      ? 'Checking...'
      : ready
        ? `Ready (${model?.sizeMB ?? '?'} MB on disk).`
        : downloading
          ? progress
            ? `Downloading ${progress.file}${typeof progress.bytes === 'number' ? ` (${(progress.bytes / 1e6).toFixed(0)}${progress.totalBytes ? `/${(progress.totalBytes / 1e6).toFixed(0)}` : ''} MB)` : ''}...`
            : 'Downloading...'
          : `Not installed (~${model?.sizeMB ?? '?'} MB download, one time, from huggingface.co).`

  return (
    <Section icon={Mic} title="Voice input">
      <Switch label="Microphone input" hint="A mic button next to the terminal input; speech is recognised entirely on this computer, never sent anywhere" checked={enabled} onChange={(v) => update({ stt: { ...settings.stt, enabled: v } })} />
      {enabled && (
        <>
          <Field label="Model" htmlFor="stt-model" hint="Larger models are more accurate but slower and bigger to download.">
            <select id="stt-model" className={inputCls} value={modelId} onChange={(e) => update({ stt: { ...settings.stt, modelId: e.target.value } })}>
              {STT_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} - ~{m.sizeMB} MB
                </option>
              ))}
            </select>
          </Field>
          <Field label="Language" htmlFor="stt-language" hint="Forcing your language is faster and more reliable than auto-detect.">
            <select id="stt-language" className={inputCls} value={language} onChange={(e) => update({ stt: { ...settings.stt, language: e.target.value } })}>
              {LANGUAGE_OPTIONS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Max recording length" htmlFor="stt-max" hint="A safety cap so a stuck mic can never record forever.">
            <select id="stt-max" className={inputCls} value={maxRecordSeconds} onChange={(e) => update({ stt: { ...settings.stt, maxRecordSeconds: Number(e.target.value) } })}>
              {[15, 30, 60, 90].map((s) => (
                <option key={s} value={s}>
                  {s} seconds
                </option>
              ))}
            </select>
          </Field>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-dim">
            {supported && ready === false && canDownload && (
              <GhostButton icon={Download} onClick={download} disabled={downloading}>
                {downloading ? 'DOWNLOADING…' : 'DOWNLOAD'}
              </GhostButton>
            )}
            <span>{modelLine}</span>
          </div>
          {!canDownload && ready === false && (
            <p className="text-[11px] leading-snug text-ink-dim">
              Run <code className="text-arc">npm run stt:model</code> in a terminal in the project folder, then reopen Settings.
            </p>
          )}
          {downloadError && <p className="text-[11px] leading-snug text-loss">{downloadError}</p>}
        </>
      )}
    </Section>
  )
}

export default function GeneralTab() {
  const { settings, update } = useSettings()
  const { backcast } = usePortfolioContext()

  return (
    <>
      <Section icon={Monitor} title="Display">
        <Switch label="24-hour clock" checked={settings.clock24h} onChange={(v) => update({ clock24h: v })} />
        <Switch label="Show seconds" checked={settings.showSeconds} onChange={(v) => update({ showSeconds: v })} />
        <Switch label="Animations" hint="Off freezes all motion, including the AI core and auto-scrolling lists" checked={settings.animations} onChange={(v) => update({ animations: v })} />
      </Section>

      <Section icon={RefreshCw} title="Live data">
        <Field label="Prices & movers refresh" htmlFor="refresh" hint="Headlines refresh every 5 min; the events calendar every 6 h.">
          <select id="refresh" className={inputCls} value={settings.refreshSec} onChange={(e) => update({ refreshSec: Number(e.target.value) })}>
            {REFRESH_OPTIONS.map((s) => (
              <option key={s} value={s}>
                every {s < 60 ? `${s} seconds` : `${s / 60} min`}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      <VoiceInputSection />

      <Section icon={FlaskConical} title="Net-worth chart">
        <Switch label="Estimated history" hint="Fills the chart before your first recorded point with a dashed, ESTIMATED back-calculation" checked={settings.estimatedHistory} onChange={(v) => update({ estimatedHistory: v })} />
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-dim">
          <GhostButton icon={FlaskConical} onClick={backcast.rebuild} disabled={backcast.generating}>
            {backcast.generating ? 'BUILDING…' : 'REBUILD'}
          </GhostButton>
          <span>
            {backcast.data
              ? backcast.data.method === 'market-model'
                ? `Real market moves (${backcast.data.drivers.join(', ')}), built ${formatDateTime(backcast.data.generatedAt, { dateStyle: 'short', timeStyle: 'short' })}`
                : 'Simulated - no market data was reachable when it was built'
              : 'Not built yet'}
          </span>
        </div>
        <p className="text-[11px] leading-snug text-ink-dim">Assumes today's allocation was held throughout; ignores deposits, trades and currency moves. Your recorded history is never changed.</p>
      </Section>
    </>
  )
}

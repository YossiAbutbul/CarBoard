import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Car } from '../types'
import { useApp } from '../data/AppData'
import { carKm, readingError } from '../domain/odometer'
import { useBackLayer } from '../lib/back'
import { userMessage } from '../lib/errors'
import { agoText, fmtNum } from '../lib/i18n'
import { todayIso } from '../lib/dates'

/**
 * Once a week, on entering the app (see lib/kmAsk): what does the odometer say? One window however many
 * cars there are, a field for each; a field left empty leaves that car as it is.
 */
export function KmPrompt({ cars, onClose }: { cars: Car[]; onClose(): void }) {
  const { data, actions } = useApp()
  const [values, setValues] = useState<Record<string, string>>({})
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const typed = cars.filter(c => values[c.id])
  useBackLayer(true, onClose)

  async function save() {
    if (busy || !typed.length) return
    const readings = (c: Car) => data.readings.filter(r => r.car_id === c.id)
    // all of them are checked first, so nothing is saved while one is wrong
    const bad = typed.map(c => [c.id, readingError(readings(c), Number(values[c.id]))]).filter(([, e]) => e)
    setErrs(Object.fromEntries(bad))
    if (bad.length) return
    setBusy(true)
    for (const c of typed) {
      const { last } = carKm(readings(c))
      // saved a moment ago, before another car's failed: not twice
      if (last?.km === Number(values[c.id]) && last.date === todayIso()) continue
      try {
        await actions.addReading(c.id, Number(values[c.id]), 'manual')
      } catch (e) {
        setErrs({ [c.id]: userMessage(e) })
        return setBusy(false)
      }
    }
    onClose()
  }

  const title = cars.length > 1 ? 'בוא נעדכן כמה ק״מ יש לך ברכבים' : 'בוא נעדכן כמה ק״מ יש לך ברכב'
  return createPortal(
    // a tap outside closes it, unless a number was typed
    <div className="dialog-overlay" onClick={() => !typed.length && onClose()}>
      <form
        className="dialog km-prompt"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        <b>{title}</b>
        <div className="km-prompt-cars">
          {cars.map(c => {
            const { last, checkedDaysAgo } = carKm(data.readings.filter(r => r.car_id === c.id))
            return (
              <label key={c.id}>
                <span>{c.name}</span>
                {last && (
                  <small>
                    קודם: {fmtNum(last.km)} · {agoText(checkedDaysAgo ?? 0)}
                  </small>
                )}
                <input
                  className="in"
                  inputMode="numeric"
                  enterKeyHint="done"
                  placeholder="ק״מ מהלוח"
                  value={values[c.id] ? fmtNum(Number(values[c.id])) : ''}
                  onChange={e => {
                    setValues({ ...values, [c.id]: e.target.value.replace(/\D/g, '').slice(0, 7) })
                    setErrs({})
                  }}
                />
                {errs[c.id] && <em role="alert">{errs[c.id]}</em>}
              </label>
            )
          })}
        </div>
        <div className="dialog-btns">
          <button type="button" className="dialog-cancel" onClick={onClose}>
            לא עכשיו
          </button>
          <button className="dialog-ok" disabled={busy || !typed.length}>
            {busy ? <span className="spin inline" /> : 'שמירה'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

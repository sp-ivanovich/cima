/** Help page section "Planos y anotaciones 3D" (content in content.ts, DRAWING_TEXT). */
import { Icon } from '../components/Icon'
import { Markdown } from '../components/Markdown'
import { DRAWING_TEXT } from './content'

export function DrawingHelpSection() {
  return (
    <section id="planos">
      <h2>Planos y anotaciones 3D</h2>
      <Markdown text={DRAWING_TEXT.intro} />
      <div className="two-col">
        <div className="cap-card">
          <Icon name="sheet" size={18} />
          <h3>Qué lleva el plano</h3>
          <ul className="help-list">
            {DRAWING_TEXT.what.map((t) => (
              <li key={t}>
                <Markdown text={t} />
              </li>
            ))}
          </ul>
        </div>
        <div className="cap-card">
          <Icon name="sparkle" size={18} />
          <h3>Cómo se usa</h3>
          <ul className="help-list">
            {DRAWING_TEXT.use.map((t) => (
              <li key={t}>
                <Markdown text={t} />
              </li>
            ))}
          </ul>
        </div>
      </div>
      <h3>Anotaciones 3D</h3>
      <ul className="help-list">
        {DRAWING_TEXT.annotations.map((t) => (
          <li key={t}>
            <Markdown text={t} />
          </li>
        ))}
      </ul>
      <div className="two-col">
        <div className="info-card ok">
          <h3>
            <Icon name="bolt" size={14} /> En CATIA
          </h3>
          <ul>
            {DRAWING_TEXT.catia.map((t) => (
              <li key={t}>
                <Markdown text={t} />
              </li>
            ))}
          </ul>
        </div>
        <div className="info-card warn">
          <h3>
            <Icon name="warn" size={14} /> A tener en cuenta
          </h3>
          <ul>
            {DRAWING_TEXT.limits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

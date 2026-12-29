import { useState } from 'react';
import { ArrowRight, BellRing, Boxes, CheckCircle2, ScanLine, Send, Sparkles } from 'lucide-react';
import { SO } from '../so';

export default function LandingPage({ onLoginClick }) {
  const [prompt, setPrompt] = useState('');

  function submitPrompt(event) {
    event.preventDefault();
    onLoginClick(prompt.trim());
  }

  return (
    <div className="public-website">
      <header className="public-nav">
        <a className="public-brand" href="#top" aria-label={SO.appName}>
          <span className="public-brand-mark"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
          <span><strong>{SO.appName}</strong><small>{SO.appTagline}</small></span>
        </a>

        <nav className="public-nav-links" aria-label={SO.profile.navigation}>
          <a href="#how-it-works">{SO.landing.howItWorks}</a>
        </nav>

        <button type="button" className="public-login-button" onClick={onLoginClick}>
          {SO.landing.signIn}<ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <main id="top">
        <section className="public-hero">
          <div className="public-hero-copy">
            <div className="public-eyebrow"><span className="ai-live-dot" /><Sparkles className="h-4 w-4" aria-hidden="true" />{SO.landing.eyebrow}</div>
            <h1>{SO.landing.headline}</h1>
            <p>{SO.landing.description}</p>
            <div className="public-hero-actions">
              <button type="button" onClick={() => onLoginClick('')} className="public-primary-button">{SO.landing.start}<ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
              <a href="#how-it-works" className="public-secondary-button">{SO.landing.howItWorks}</a>
            </div>
          </div>

          <div className="public-agent-preview" aria-label={SO.landing.previewTitle}>
            <div className="public-agent-window-bar">
              <div className="public-agent-dots" aria-hidden="true"><i /><i /><i /></div>
              <span>{SO.landing.previewTitle}</span>
              <div className="public-agent-ready"><span className="ai-live-dot" />{SO.landing.previewStatus}</div>
            </div>
            <div className="public-agent-window-body">
              <div className="public-preview-greeting">
                <span className="public-preview-icon"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
                <div><strong>{SO.landing.previewTitle}</strong><p>{SO.landing.previewMessage}</p></div>
              </div>
              <div className="public-preview-question">{SO.landing.sampleQuestion}</div>
              <div className="public-preview-reply"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{SO.landing.previewHint}</span></div>
              <form className="public-preview-composer" onSubmit={submitPrompt}>
                <label className="sr-only" htmlFor="public-agent-prompt">{SO.landing.askLabel}</label>
                <input
                  id="public-agent-prompt"
                  value={prompt}
                  onChange={event => setPrompt(event.target.value)}
                  placeholder={SO.landing.askPlaceholder}
                />
                <button type="submit" aria-label={SO.landing.askLabel} title={SO.landing.askHint}>
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="public-feature-section">
          <div className="public-section-heading">
            <span>{SO.landing.eyebrow}</span>
            <h2>{SO.landing.featuresTitle}</h2>
          </div>
          <div className="public-feature-grid">
            <article className="public-feature-card">
              <span className="public-feature-icon"><BellRing className="h-5 w-5" aria-hidden="true" /></span>
              <h3>{SO.landing.featureStockTitle}</h3>
              <p>{SO.landing.featureStockBody}</p>
            </article>
            <article className="public-feature-card">
              <span className="public-feature-icon"><ScanLine className="h-5 w-5" aria-hidden="true" /></span>
              <h3>{SO.landing.featureIntakeTitle}</h3>
              <p>{SO.landing.featureIntakeBody}</p>
            </article>
            <article className="public-feature-card">
              <span className="public-feature-icon"><Boxes className="h-5 w-5" aria-hidden="true" /></span>
              <h3>{SO.landing.featureDraftTitle}</h3>
              <p>{SO.landing.featureDraftBody}</p>
            </article>
          </div>
        </section>
      </main>

      <footer className="public-footer">{SO.disclaimer}</footer>
    </div>
  );
}

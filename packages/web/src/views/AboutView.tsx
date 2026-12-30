import { useT } from '../i18n/index.js'

export function AboutView(): React.JSX.Element {
  const t = useT()
  return (
    <main className="about-page">
      <h1>{t('About.Heading')}</h1>

      <section className="panel" aria-labelledby="about-legal-heading">
        <h2 id="about-legal-heading">{t('About.Legal.Heading')}</h2>
        <p>
          {t('About.Legal.LicensePrefix')}{' '}
          <a
            href="https://www.apache.org/licenses/LICENSE-2.0"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('General.License.Apache2')}
          </a>
          .
        </p>
        <p>{t('About.Legal.Trademark')}</p>
        <p>{t('About.Legal.Affiliation')}</p>
        <p>{t('About.Legal.Ownership')}</p>
      </section>

      <section className="panel" aria-labelledby="about-code-heading">
        <h2 id="about-code-heading">{t('About.Code.Heading')}</h2>
        <p>
          {t('About.Code.AvailablePrefix')}{' '}
          <a href="https://github.com/cash1981/playciv" target="_blank" rel="noopener noreferrer">
            {t('About.Code.RepoLink')}
          </a>
          . {t('About.Code.BrowsePrefix')}{' '}
          <a
            href="https://github.com/cash1981/playciv/tree/main/packages/web"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('About.Code.FrontendLink')}
          </a>
          ,{' '}
          <a
            href="https://github.com/cash1981/playciv/tree/main/packages/server"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('About.Code.BackendLink')}
          </a>
          , {t('About.Code.And')}{' '}
          <a
            href="https://github.com/cash1981/playciv/tree/main/packages/engine"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('About.Code.EngineLink')}
          </a>{' '}
          {t('About.Code.BrowseSuffix')}
        </p>
      </section>

      <section className="panel" aria-labelledby="about-credits-heading">
        <h2 id="about-credits-heading">{t('About.Credits.Heading')}</h2>
        <ul>
          <li>{t('About.Credits.Stacking')}</li>
          <li>{t('About.Credits.CombatHand')}</li>
        </ul>
      </section>

      <section className="panel" aria-labelledby="about-contact-heading">
        <h2 id="about-contact-heading">{t('About.Contact.Heading')}</h2>
        <p>
          {t('About.Contact.Prefix')} <b>cash '@' playciv.app</b>
        </p>
      </section>
    </main>
  )
}

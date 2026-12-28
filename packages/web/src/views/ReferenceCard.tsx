/**
 * One card in a `ReferenceDialog`: its printed artwork, its name and the
 * caller's text. A reference is public player aid, so a missing image simply
 * leaves the name and text readable, as the old app did when an item had no
 * artwork.
 */

import type { ReactNode } from 'react'

interface Props {
  readonly name: string
  readonly image: string | null
  readonly imageAlt: string
  readonly imageSize?: 'card' | 'token'
  readonly children?: ReactNode
}

export function ReferenceCard({
  name,
  image,
  imageAlt,
  imageSize = 'card',
  children,
}: Props): React.JSX.Element {
  const imageClassName =
    imageSize === 'token' ? 'reference-card-image reference-card-image--token' : 'reference-card-image'
  return (
    <article className="reference-card">
      {image !== null && (
        <img className={imageClassName} src={image} alt={imageAlt} loading="lazy" />
      )}
      <div className="reference-card-copy">
        <h3>{name}</h3>
        {children}
      </div>
    </article>
  )
}

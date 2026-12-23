/** Nostr Nests doesn't let other sites show its pages in a frame (X-Frame-Options), so a room opens on its own site. */
export const NestsButton = ({ url }: { url: string }) => (
  <div className="not-found-container">
    <p style={{ marginBottom: '15px' }}>This room opens on nostrnests.com, in a new tab.</p>
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: 'inline-block',
        padding: '10px 20px',
        background: 'var(--myspace-orange)',
        color: '#fff',
        fontWeight: 'bold',
        textDecoration: 'none',
      }}
    >
      Open in Nests
    </a>
  </div>
);

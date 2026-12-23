import React from 'react';

/**
 * Keeps one failing screen from taking the whole app down to a blank white page.
 * React unmounts the entire tree when an error (a render error, a lazy chunk that fails to load, or an effect
 * cleanup that throws) reaches the root with no boundary above it. With a boundary, only this part is replaced by
 * a message, the rest of the page (for example the Admin sidebar) stays usable, and moving to another page works.
 *
 * `resetKey`: when it changes (for example the pathname), the boundary clears its error and tries again, so
 * navigating away from a broken screen needs no manual refresh.
 * Nothing about the user or the error message is sent anywhere; the error is only written to the console.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
    this.retry = this.retry.bind(this);
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('[ARYA PATHSHALA] A screen failed to render:', error && error.message, info && info.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  retry() {
    this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { title = 'Something went wrong on this page' } = this.props;
    return (
      <div role="alert" style={{ padding: 24, maxWidth: 640, margin: '24px auto' }}>
        <h2 style={{ marginTop: 0 }}>{title}</h2>
        <p>The rest of the site is still working. You can try again, pick another page from the menu, or reload this page.</p>
        <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ap-btn ap-btn--primary" onClick={this.retry}>Try again</button>
          <button type="button" className="ap-btn ap-btn--ghost" onClick={() => window.location.reload()}>Reload page</button>
        </p>
      </div>
    );
  }
}

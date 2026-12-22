import { Component, type ReactNode } from "react";

/** A page that fails to draw says why, instead of staying blank: the reader can send that line to whoever runs DeepRead. */
export class CrashScreen extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <main role="alert" style={{ padding: "2rem 1.25rem", overflowWrap: "anywhere" }}>
        <h1>DeepRead could not show this page.</h1>
        <p>{this.state.message}</p>
        <button type="button" className="quiet-button" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}

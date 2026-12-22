import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RoadTripGame } from './components/RoadTripGame';

interface ErrorBoundaryState {
  hasError: boolean;
}

class SceneErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Road Trip 3D error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-screen bg-[#0b0f17] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 text-center">
            <h1 className="text-lg font-semibold text-white">Unable to load Road Trip 3D</h1>
            <p className="mt-2 text-sm text-slate-400">
              An error occurred while initializing the 3D driving simulation.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 px-4 py-2 rounded-lg bg-sky-400 text-slate-950 text-sm font-semibold hover:bg-sky-300 transition-colors cursor-pointer"
            >
              Reload game
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <SceneErrorBoundary>
      <RoadTripGame />
    </SceneErrorBoundary>
  );
}

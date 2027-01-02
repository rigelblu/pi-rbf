import { Component, type ReactNode } from "react";

/** An error in one of our parts takes away that part, and never the box he writes in. */
export class Safe extends Component<{ readonly children: ReactNode; readonly fallback?: ReactNode }, { readonly broke: boolean }> {
	override state = { broke: false };

	static getDerivedStateFromError() {
		return { broke: true };
	}

	override render() {
		return this.state.broke ? (this.props.fallback ?? null) : this.props.children;
	}
}

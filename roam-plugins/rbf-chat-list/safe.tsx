import { Component, type ReactNode } from "react";

/** An error in our part draws nothing there, and says so to `onBroke`. */
export class Safe extends Component<{ readonly children: ReactNode; readonly onBroke?: () => void }, { readonly broke: boolean }> {
	override state = { broke: false };

	static getDerivedStateFromError() {
		return { broke: true };
	}

	override componentDidCatch() {
		this.props.onBroke?.();
	}

	override render() {
		return this.state.broke ? null : this.props.children;
	}
}

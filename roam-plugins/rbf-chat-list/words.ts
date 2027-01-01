// Times as he reads them, by the server's clock.
import { clockAt, wakeDay } from "./rules.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "3:40 pm", "9 am" */
export function timeText(ms: number, zone: string): string {
	const { hour, minute } = clockAt(ms, zone);
	return `${hour % 12 || 12}${minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`} ${hour < 12 ? "am" : "pm"}`;
}

/** "Jan 14" */
export function dateText(ms: number, zone: string): string {
	const { month, day } = clockAt(ms, zone);
	return `${MONTHS[month - 1]} ${day}`;
}

/** When a chat comes back, as its row says it: "3:40 pm", "tomorrow", "Jan 14". */
export function wakeText(ms: number, now: number, zone: string, tomorrow: string): string {
	const day = wakeDay(ms, now, zone);
	return day === "today" ? timeText(ms, zone) : day === "tomorrow" ? tomorrow : dateText(ms, zone);
}

/** The same, whole: "tomorrow, 9 am", "Jan 14, 9 am". */
export function wholeWakeText(ms: number, now: number, zone: string, tomorrow: string): string {
	return wakeDay(ms, now, zone) === "today" ? timeText(ms, zone) : `${wakeText(ms, now, zone, tomorrow)}, ${timeText(ms, zone)}`;
}

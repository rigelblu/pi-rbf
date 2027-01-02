import { plugin } from "@earendil-works/pi-roam/v1";

export const chatList = plugin("rbf.chat-list");

/** The name New gives a chat. Roam gives it a name of its own with its first message. */
export const NEW_CHAT = "New chat";

const chats = (count: number) => (count === 1 ? "1 chat" : `${count} chats`);

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
const nth = (place: number) => {
	const end = place % 100 > 10 && place % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][place % 10] ?? "th");
	return `${place}${end}`;
};

export const messages = chatList.messages({
	en: {
		list: "Chats",
		byStatus: "By status",
		search: "Search",
		inbox: "Inbox",
		inboxWait: (wait: number, ask: number) => (ask > 0 ? `Inbox: ${wait} wait, ${ask} ask` : `Inbox: ${wait} wait`),
		newChat: NEW_CHAT,
		draft: "Draft",
		newThread: "New chat under this one",
		settings: "Settings",
		home: "Home",
		showList: "Show the chat list",

		pinned: "Pinned",
		doing: "Doing",
		snoozed: "Snoozed",
		next: "Next",
		upcoming: "Upcoming",
		future: "Future",
		closed: "Closed",
		recentlyClosed: "Recently Closed",
		archived: "Archived",
		noStatus: "No status yet",

		until: "until…",
		breakUntil: "A break, until",
		inAnHour: "In an hour",
		thisEvening: "This evening",
		inTheMorning: "In the morning",
		pausedUntil: "Paused, until",
		monday: "Monday",
		anotherDay: "Another day…",
		stuckUntil: "Stuck, until",
		anotherChat: "Another chat is closed…",
		parked: "Parked",
		noDate: "No date",
		backOn: (when: string) => `Back on ${when}`,
		clickTheChat: "Click the chat it waits for",
		tomorrow: "tomorrow",
		after: (name: string) => `after ${name}`,
		snoozedUntil: (when: string) => `Snoozed until ${when}`,
		snoozedAfter: (name: string) => `Snoozed until ${name} is closed`,
		keptInDoing: (status: string, name: string) => `${status}. In Doing because ${name} is`,

		pin: "Pin",
		unpin: "Unpin",
		markUnread: "Mark as unread",
		markRead: "Mark as read",
		rename: "Rename",
		status: "Status",
		share: "Share",
		move: "Move",
		archive: "Archive",
		delete: "Delete",
		bringBack: "Bring back",
		cancel: "Cancel",
		archiveAsks: (threads: number) => `Archive this chat${threads > 0 ? ` and its ${threads === 1 ? "thread" : `${threads} threads`}` : ""}? What runs in ${threads > 0 ? "their" : "its"} terminals stops.`,
		deleteTitle: (name: string) => `Delete ${name}?`,
		deleteDraft: "Delete this draft?",
		deleteDraftText: "What you wrote is gone for good.",
		deleteText: "This chat and everything in it is gone for good.",

		asks: "asks you something",
		broke: "stopped on an error",
		works: "works",
		finished: "finished",
		stopped: (why: string) => (why === "" ? "Stopped on an error" : `Stopped: ${why}`),
		placeInLine: (place: number) => `${nth(place)} in line`,
		placeSince: (place: number, since: string) => `${nth(place)} in line, since ${since}`,
		threads: chats,

		loading: "Loading…",
		noChats: "No chats yet",
		noGroups: "Your groups aren't there right now.",
		notSaved: "Not saved. Try again.",
		notSavedOffline: "Not saved. You're offline.",
		notArchived: (name: string) => `Couldn't archive ${name}.`,
		notBroughtBack: (name: string) => `Couldn't bring back ${name}.`,

		underItself: "That one stands under this chat already",
		waitsForItself: "That one already waits for this chat",
		noSuchTime: "That time has gone by",
		notJustMade: "That chat isn't one this agent just started",

		openFirst: "Open the chat that waits longest",
		toggleRead: "Mark this chat as read or unread",
		sendBack: "Send this chat to the back of the line",
		openSettings: "Open or close global settings",
	},
});

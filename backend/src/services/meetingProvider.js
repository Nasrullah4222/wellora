const adapters = new Map();

export function registerMeetingAdapter(platform, adapter) {
  if (!["ZOOM", "GOOGLE_MEET"].includes(platform) || typeof adapter?.createMeeting !== "function") {
    throw new TypeError("A Zoom or Google Meet adapter with createMeeting() is required.");
  }
  adapters.set(platform, adapter);
}

export async function createMeetingForAppointment({ platform, appointmentId, scheduledAt }) {
  const adapter = adapters.get(platform);
  if (!adapter) return { status: "manual_required", meetingLink: null };
  const meetingLink = await adapter.createMeeting({ appointmentId, scheduledAt });
  const url = typeof meetingLink === "string" ? new URL(meetingLink) : null;
  const validHost = platform === "ZOOM"
    ? url && (url.hostname === "zoom.us" || url.hostname.endsWith(".zoom.us"))
    : url && (url.hostname === "meet.google.com" || url.hostname.endsWith(".meet.google.com"));
  if (!url || url.protocol !== "https:" || !validHost) {
    throw new Error(`The ${platform} meeting adapter returned an invalid URL.`);
  }
  return { status: "ready", meetingLink };
}

const storageKey = (appointmentId) => `wellora.meeting-link.${appointmentId}`;

export function saveTemporaryMeetingLink(appointmentId, meetingUrl) {
  try {
    window.sessionStorage.setItem(storageKey(appointmentId), meetingUrl);
    return true;
  } catch (error) {
    console.error("Could not keep the meeting link for this session:", error.message);
    return false;
  }
}

export function getTemporaryMeetingLink(appointmentId) {
  try {
    return window.sessionStorage.getItem(storageKey(appointmentId));
  } catch (error) {
    console.error("Could not read the meeting link for this session:", error.message);
    return null;
  }
}

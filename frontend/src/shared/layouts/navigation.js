export const navigation = {
  patient: [
    { label: "Overview", to: "/dashboard", icon: "grid" },
    { label: "Find a doctor", to: "/doctors", icon: "search" },
    { label: "Book an appointment", to: "/book", icon: "calendar" },
    { label: "My Appointments", to: "/appointments", icon: "calendar" },
    { label: "Diagnosis Reports", to: "/reports", icon: "file" },
    { label: "Smart Planner", to: "/smart-planner", icon: "sparkles" },
    { label: "Payments", to: "/payments", icon: "card" },
    { label: "Settings", to: "/settings", icon: "settings" },
  ],
  nurse: [
    { label: "Overview", to: "/dashboard", icon: "grid" },
    { label: "My Assignments", to: "/appointments", icon: "calendar" },
    { label: "Diagnosis Reports", to: "/reports", icon: "file" },
    { label: "Earnings", to: "/payments", icon: "wallet" },
    { label: "Settings", to: "/settings", icon: "settings" },
  ],
  admin: [
    { label: "Overview", to: "/dashboard", icon: "grid" },
    { label: "Settings", to: "/settings", icon: "settings" },
  ],
  doctor: [
    { label: "Overview", to: "/dashboard", icon: "grid" },
    { label: "Appointments", to: "/appointments", icon: "calendar" },
    { label: "Patients", to: "/patients", icon: "users" },
    { label: "Diagnosis Reports", to: "/reports", icon: "file" },
    { label: "Earnings", to: "/payments", icon: "wallet" },
    { label: "Settings", to: "/settings", icon: "settings" },
  ],
};

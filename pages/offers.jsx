import { AppShell } from "../components/app-shell.jsx";
import { OffersPage } from "../components/offers-page.jsx";
import { Design2Page } from "../components/design2-page.jsx";

export default function OffersRoute() {
  return <AppShell><Design2Page className="design2-offers"><OffersPage /></Design2Page></AppShell>;
}

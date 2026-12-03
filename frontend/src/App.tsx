import { Route, Routes } from "react-router";
import { Layout, RequireAuth } from "./components/Layout";
import { AddExpensePage } from "./pages/AddExpensePage";
import { AuthPage } from "./pages/AuthPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ScanReceiptPage } from "./pages/ScanReceiptPage";
import { SettleUpPage } from "./pages/SettleUpPage";
import { TripDetailPage } from "./pages/TripDetailPage";
import { TripsPage } from "./pages/TripsPage";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="login" element={<AuthPage mode="login" />} />
        <Route path="register" element={<AuthPage mode="register" />} />
        <Route element={<RequireAuth />}>
          <Route index element={<TripsPage />} />
          <Route path="trips/:tripId">
            <Route index element={<TripDetailPage />} />
            <Route path="expenses/new" element={<AddExpensePage />} />
            <Route path="scan" element={<ScanReceiptPage />} />
            <Route path="settle" element={<SettleUpPage />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

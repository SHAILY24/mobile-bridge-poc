import { Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./store/auth";
import { Banner } from "./components/Banner";
import { Nav } from "./components/Nav";
import { Dashboard } from "./routes/Dashboard";
import { MobileSim } from "./routes/MobileSim";
import { Architecture } from "./routes/Architecture";
import { SourceBrowser } from "./routes/SourceBrowser";

export default function App() {
  return (
    <AuthProvider>
      <Banner />
      <Nav />
      <div className="container">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/mobile-sim" element={<MobileSim />} />
          <Route path="/architecture" element={<Architecture />} />
          <Route path="/source" element={<SourceBrowser />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </AuthProvider>
  );
}

import { Routes, Route, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ProtectedRoute from './components/ProtectedRoute';
import Home from './pages/Home';
import Explore from './pages/Explore';
import LabDetails from './pages/LabDetails';
import { HowItWorks, Features, About, Insurance, Contact } from './pages/InfoPages';
import { Login, Register } from './pages/Auth';
import AdminLogin from './pages/AdminLogin';
import { Bookings, BookingDetail, Payment } from './pages/Bookings';
import { Notifications, Assistant, InsuranceEnquiry, Profile, MyReviews, UserDashboard } from './pages/Common';
import { VerifyPage, OwnerSessions, ActivityPage } from './pages/Operations';
import { OwnerOverview, OwnerLabs, OwnerBookings, MaintenancePage, Earnings, OwnerReviews } from './pages/Owner';
import { AdminOverview, AdminLabs, AdminUsers, AdminReviews, AdminBookings, AdminPayments, AdminInsurance, AdminMaintenance } from './pages/Admin';
import { AdminAiControl } from './pages/AdminAiControl';
import ChatWidget from './features/ai/chatbot/ChatWidget';
import AiInsights from './pages/AiInsights';
import { OwnerRevenue, AdminRevenue, OwnerPricing } from './pages/Finance';
import { PaymentsPage as BillingPayments, InvoicesPage, InvoiceView } from './pages/Billing';
import ReportsPage from './pages/Reports';
import BookLab from './pages/BookLab';
function ScrollTop() { const { pathname } = useLocation(); useEffect(() => { window.scrollTo(0, 0); }, [pathname]); return null; }
const Site = ({ children }) => <><Navbar />{children}<Footer /></>;
const P = (roles, el) => <ProtectedRoute roles={roles}>{el}</ProtectedRoute>;
const U = ['user'], O = ['owner'], A = ['admin'], OA = ['owner', 'admin'], ALL = ['user', 'owner', 'admin'];
export default function App() {
  return <><ScrollTop /><ChatWidget labLink={(l) => `/labs/${l.id}`} /><Routes>
    <Route path="/" element={<Site><Home /></Site>} /><Route path="/explore" element={<Site><Explore /></Site>} /><Route path="/labs/:id" element={<Site><LabDetails /></Site>} />
    <Route path="/how-it-works" element={<Site><HowItWorks /></Site>} /><Route path="/features" element={<Site><Features /></Site>} /><Route path="/about" element={<Site><About /></Site>} /><Route path="/contact" element={<Site><Contact /></Site>} />
    <Route path="/login" element={<Login />} /><Route path="/register" element={<Register />} /><Route path="/admin/login" element={<AdminLogin />} />
    {/* The public /insurance info page is replaced by the enquiry form for logged-in users */}
    <Route path="/insurance" element={P(U, <InsuranceEnquiry />)} />
    <Route path="/dashboard" element={P(U, <UserDashboard />)} /><Route path="/book" element={P(U, <BookLab />)} /><Route path="/bookings" element={P(U, <Bookings />)} /><Route path="/bookings/:id" element={P(ALL, <BookingDetail />)} /><Route path="/payment/:id" element={P(U, <Payment />)} /><Route path="/reviews" element={P(U, <MyReviews />)} />
    <Route path="/payments" element={P(ALL, <BillingPayments />)} /><Route path="/invoices" element={P(ALL, <InvoicesPage />)} /><Route path="/invoices/:id" element={P(ALL, <InvoiceView />)} /><Route path="/reports" element={P(ALL, <ReportsPage />)} />
    <Route path="/assistant" element={P(U, <Assistant />)} /><Route path="/notifications" element={P(ALL, <Notifications />)} /><Route path="/profile" element={P(ALL, <Profile />)} /><Route path="/verify" element={P(OA, <VerifyPage />)} /><Route path="/activity" element={P(ALL, <ActivityPage />)} />
    <Route path="/insights" element={P(ALL, <AiInsights />)} />
    <Route path="/owner" element={P(O, <OwnerOverview />)} /><Route path="/owner/labs" element={P(O, <OwnerLabs />)} /><Route path="/owner/bookings" element={P(O, <OwnerBookings />)} /><Route path="/owner/maintenance" element={P(O, <MaintenancePage />)} /><Route path="/owner/sessions" element={P(OA, <OwnerSessions />)} /><Route path="/owner/earnings" element={P(O, <Earnings />)} /><Route path="/owner/revenue" element={P(O, <OwnerRevenue />)} /><Route path="/owner/pricing" element={P(O, <OwnerPricing />)} /><Route path="/owner/reviews" element={P(O, <OwnerReviews />)} />
    <Route path="/admin" element={P(A, <AdminOverview />)} /><Route path="/admin/ai-control" element={P(A, <AdminAiControl />)} /><Route path="/admin/labs" element={P(A, <AdminLabs />)} /><Route path="/admin/users" element={P(A, <AdminUsers />)} /><Route path="/admin/reviews" element={P(A, <AdminReviews />)} /><Route path="/admin/bookings" element={P(A, <AdminBookings />)} /><Route path="/admin/payments" element={P(A, <AdminPayments />)} /><Route path="/admin/revenue" element={P(A, <AdminRevenue />)} /><Route path="/admin/maintenance" element={P(A, <AdminMaintenance />)} /><Route path="/admin/insurance" element={P(A, <AdminInsurance />)} />
    <Route path="*" element={<Site><main className="not-found"><h1>Page not found</h1><a href="/">Return home</a></main></Site>} />
  </Routes></>;
}

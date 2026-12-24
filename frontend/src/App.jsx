import { useState, lazy, Suspense } from 'react';

import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import ProtectedRoute from './components/layout/ProtectedRoute';
import DashboardLayout from './components/layout/DashboardLayout';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage'));
const DashboardPage = lazy(() => import('./pages/user/DashboardPage'));
const VehicleDetailPage = lazy(() => import('./pages/user/VehicleDetailPage'));
const HistoryPage = lazy(() => import('./pages/user/HistoryPage'));
const ReportPage = lazy(() => import('./pages/user/ReportPage'));
const SensorLogsPage = lazy(() => import('./pages/user/SensorLogsPage'));
const TrackingPage = lazy(() => import('./pages/user/TrackingPage'));
const FuelAnalyticsPage = lazy(() => import('./pages/user/FuelAnalyticsPage'));
const FuelRawDataPage = lazy(() => import('./pages/user/FuelRawDataPage'));
const ManualFuelEntryPage = lazy(() => import('./pages/user/ManualFuelEntryPage'));
const DeviceDataPage = lazy(() => import('./pages/user/DeviceDataPage'));
const VehicleCompliancePage = lazy(() => import('./pages/user/VehicleCompliancePage'));
const PartyLedgerPage = lazy(() => import('./pages/user/PartyLedgerPage'));
const VehiclesAdminPage = lazy(() => import('./pages/admin/VehiclesAdminPage'));
const OrgsAdminPage = lazy(() => import('./pages/admin/OrgsAdminPage'));
const UsersAdminPage = lazy(() => import('./pages/admin/UsersAdminPage'));
const EditOrganizationPage = lazy(() => import('./pages/admin/EditOrganizationPage'));
const EditOrgAlertsPage = lazy(() => import('./pages/admin/EditOrgAlertsPage'));
const SiteNotificationPage = lazy(() => import('./pages/admin/SiteNotificationPage'));
const OrgTrackAdminPage = lazy(() => import('./pages/admin/OrgTrackAdminPage'));
const GroupsAdminPage = lazy(() => import('./pages/admin/GroupsAdminPage'));
const DevicesAdminPage = lazy(() => import('./pages/admin/DevicesAdminPage'));
const EditVehiclePage = lazy(() => import('./pages/admin/EditVehiclePage'));
const MigrationPage = lazy(() => import('./pages/admin/MigrationPage'));
const AddUserVehiclePage = lazy(() => import('./pages/admin/AddUserVehiclePage'));
const EditCalibratePage = lazy(() => import('./pages/admin/EditCalibratePage'));
const RenameVehiclePage = lazy(() => import('./pages/admin/RenameVehiclePage'));
const OnBoardDevicePage = lazy(() => import('./pages/admin/OnBoardDevicePage'));
const AlertsAdminPage = lazy(() => import('./pages/admin/AlertsAdminPage'));
const ReportsAdminPage = lazy(() => import('./pages/admin/ReportsAdminPage'));
const TripReportPage = lazy(() => import('./pages/reports/TripReportPage'));
const DailyTripReportPage = lazy(() => import('./pages/reports/DailyTripReportPage'));
const DailyDistanceReportPage = lazy(() => import('./pages/reports/DailyDistanceReportPage'));
const RouteHistoryReportPage = lazy(() => import('./pages/reports/RouteHistoryReportPage'));
const OverspeedingReportPage = lazy(() => import('./pages/reports/OverspeedingReportPage'));
const StoppageReportPage = lazy(() => import('./pages/reports/StoppageReportPage'));
const IdleReportPage = lazy(() => import('./pages/reports/IdleReportPage'));
const ConsolidatedReportPage = lazy(() => import('./pages/reports/ConsolidatedReportPage'));
const FuelReportsPage = lazy(() => import('./pages/reports/FuelReportsPage'));
const FuelRefillReportPage = lazy(() => import('./pages/reports/FuelRefillReportPage'));
const FuelTheftReportPage = lazy(() => import('./pages/reports/FuelTheftReportPage'));
const FuelConsumptionReportPage = lazy(() => import('./pages/reports/FuelConsumptionReportPage'));
const KmplMileageReportPage = lazy(() => import('./pages/reports/KmplMileageReportPage'));
const IndividualReportPage = lazy(() => import('./pages/reports/IndividualReportPage'));
const ManualTripsReportPage = lazy(() => import('./pages/reports/ManualTripsReportPage'));
const IgnitionReportPage = lazy(() => import('./pages/reports/IgnitionReportPage'));
const VehicleActivityReportPage = lazy(() => import('./pages/reports/VehicleActivityReportPage'));
const GeofenceTransitReportPage = lazy(() => import('./pages/reports/GeofenceTransitReportPage'));
const GeofenceSinglePlaceReportPage = lazy(() => import('./pages/reports/GeofenceSinglePlaceReportPage'));
const GeofenceOneWayReportPage = lazy(() => import('./pages/reports/GeofenceOneWayReportPage'));
const GeofenceTwoWayReportPage = lazy(() => import('./pages/reports/GeofenceTwoWayReportPage'));
const GeofenceRoundTripReportPage = lazy(() => import('./pages/reports/GeofenceRoundTripReportPage'));
const OrganizationProfilePage = lazy(() => import('./modules/profile/OrganizationProfilePage'));
const DealerProfilePage = lazy(() => import('./modules/profile/DealerProfilePage'));
const DealersDashboardPage = lazy(() => import('./pages/admin/DealersDashboardPage'));
const DealerProfileDetailsPage = lazy(() => import('./pages/admin/DealerProfileDetailsPage'));
const AuditLogsAdminPage = lazy(() => import('./pages/admin/AuditLogsAdminPage'));
const SettingsAdminPage = lazy(() => import('./pages/admin/SettingsAdminPage'));
const BillingAdminPage = lazy(() => import('./pages/admin/BillingAdminPage'));
const CustomerRenewalsPage = lazy(() => import('./pages/user/CustomerRenewalsPage'));
const AlertsPage = lazy(() => import('./pages/user/AlertsPage'));
const TripManagerPage = lazy(() => import('./pages/user/TripManagerPage'));
const MiningRegistrationsAdminPage = lazy(() => import('./pages/admin/MiningRegistrationsAdminPage'));
const AdminTerminalPage = lazy(() => import('./pages/admin/AdminTerminalPage'));
const ObdTerminalPage = lazy(() => import('./pages/admin/ObdTerminalPage'));
const FuelWatcherPage = lazy(() => import('./pages/admin/FuelWatcherPage'));
const WhatsAppSettingsPage = lazy(() => import('./pages/admin/WhatsAppSettingsPage'));
const CertificateVerifyPage = lazy(() => import('./pages/CertificateVerifyPage'));
const SwitchLoginPage = lazy(() => import('./pages/admin/SwitchLoginPage'));
const FleetFuelOverviewPage = lazy(() => import('./pages/user/FleetFuelOverviewPage'));
const NonSensorFuelGraphPage = lazy(() => import('./pages/user/NonSensorFuelGraphPage'));
const NonSensorFuelReportPage = lazy(() => import('./pages/reports/NonSensorFuelReportPage'));
const SupportTicketsPage = lazy(() => import('./pages/user/SupportTicketsPage'));
const SupportTicketsAdminPage = lazy(() => import('./pages/admin/SupportTicketsAdminPage'));

function App() {
  // Share vehicles state list globally to update the Topbar statistics dynamically
  const [vehicles, setVehicles] = useState([]);

  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <Suspense fallback={<div className="flex h-screen items-center justify-center text-gray-500">Loading...</div>}>
            <Routes>
              {/* Public authentication and verification routes */}
              <Route path="/switch-login/:userId" element={<SwitchLoginPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/login/:dealerSlug" element={<LoginPage />} />
              <Route path="/public/login" element={<LoginPage />} />
              <Route path="/:dealerSlug/login" element={<LoginPage />} />
              <Route path="/:dealerSlug/public/login" element={<LoginPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
              <Route path="/verify/certificate" element={<CertificateVerifyPage />} />
              <Route path="/verify/certificate/:id" element={<CertificateVerifyPage />} />
              <Route path="/verify" element={<CertificateVerifyPage />} />
              <Route path="/verify/:id" element={<CertificateVerifyPage />} />
              <Route path="/certificate" element={<CertificateVerifyPage />} />
              <Route path="/certificate/verify" element={<CertificateVerifyPage />} />
              <Route path="/certificate/:id" element={<CertificateVerifyPage />} />
              <Route path="/ShowVehDetails.html" element={<CertificateVerifyPage />} />

              {/* Guarded dashboard route layout shell */}
              <Route path="/" element={<DashboardLayout vehicles={vehicles} setVehicles={setVehicles} />}>
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="dashboard" element={<DashboardPage setAppVehicles={setVehicles} />} />
                <Route path="tracking" element={<TrackingPage setAppVehicles={setVehicles} />} />
                <Route path="fuel-overview" element={<FleetFuelOverviewPage />} />
                <Route path="fuel-graph" element={<NonSensorFuelGraphPage />} />
                <Route path="fuel-trend" element={<NonSensorFuelGraphPage />} />
                <Route path="fuel-analytics" element={<FuelAnalyticsPage />} />
                <Route path="vehicle-compliance" element={<VehicleCompliancePage vehicles={vehicles} />} />
                <Route path="party-ledger" element={<PartyLedgerPage />} />
                <Route path="fuel-raw-data" element={<FuelRawDataPage />} />
                <Route path="fuel-entry" element={<ManualFuelEntryPage />} />
                <Route path="manual-fuel-entry" element={<ManualFuelEntryPage />} />
                <Route path="fuel-report" element={<NonSensorFuelReportPage />} />
                <Route path="non-sensor-fuel-report" element={<NonSensorFuelReportPage />} />
                <Route path="device-data" element={<DeviceDataPage />} />
                <Route path="device-data/:id" element={<DeviceDataPage />} />

                {/* Individual Vehicle details */}
                <Route path="vehicles/:id" element={<VehicleDetailPage />} />
                <Route path="history" element={<HistoryPage setAppVehicles={setVehicles} />} />
                <Route path="vehicles/:id/history" element={<HistoryPage setAppVehicles={setVehicles} />} />
                <Route path="vehicles/:id/report" element={<ReportPage />} />
                <Route path="vehicles/:id/messages" element={<SensorLogsPage />} />

                {/* Admin Protected Routes */}
                <Route path="admin">
                  {/* Strictly Superadmin/Dealer */}
                  <Route element={<ProtectedRoute allowedRoles={['superadmin', 'dealer']} />}>
                    {/* Admin roster management grids */}
                    <Route path="organizations" element={<OrgsAdminPage />} />
                    <Route path="organizations/edit/:id" element={<EditOrganizationPage />} />
                    <Route path="organizations/alerts/:id" element={<EditOrgAlertsPage />} />
                    <Route path="organizations/site-notifications/:id" element={<SiteNotificationPage />} />
                    <Route path="organizations/track/:id" element={<OrgTrackAdminPage />} />
                    <Route path="users" element={<UsersAdminPage />} />
                    <Route path="groups" element={<GroupsAdminPage />} />
                    <Route path="vehicles" element={<VehiclesAdminPage />} />
                    <Route path="vehicles/add" element={<EditVehiclePage />} />
                    <Route path="vehicles/new" element={<EditVehiclePage />} />
                    <Route path="vehicles/edit/:id" element={<EditVehiclePage />} />
                    <Route path="vehicles/migration/:id" element={<MigrationPage />} />
                    <Route path="vehicles/add-user/:id" element={<AddUserVehiclePage />} />
                    <Route path="vehicles/:id/add-user" element={<AddUserVehiclePage />} />
                    <Route path="vehicles/add-user" element={<AddUserVehiclePage />} />
                    <Route path="users/add" element={<AddUserVehiclePage />} />
                    <Route path="vehicles/calibrate/:id" element={<EditCalibratePage />} />
                    <Route path="vehicles/edit-calibrate/:id" element={<EditCalibratePage />} />
                    <Route path="vehicles/rename/:id" element={<RenameVehiclePage />} />
                    <Route path="vehicles/:id/rename" element={<RenameVehiclePage />} />
                    <Route path="devices" element={<DevicesAdminPage />} />
                    <Route path="billing" element={<BillingAdminPage />} />

                    <Route path="profile" element={<OrganizationProfilePage />} />
                    <Route path="dealers" element={<DealersDashboardPage />} />
                    <Route path="dealers/:id" element={<DealerProfileDetailsPage />} />
                    <Route path="dealer-profile" element={<DealerProfilePage />} />
                    <Route path="audit-logs" element={<AuditLogsAdminPage />} />
                    <Route path="settings" element={<SettingsAdminPage />} />
                    <Route path="whatsapp" element={<WhatsAppSettingsPage />} />
                    <Route path="mining-registrations" element={<MiningRegistrationsAdminPage />} />
                    <Route path="terminal" element={<AdminTerminalPage />} />
                    <Route path="obd-terminal" element={<ObdTerminalPage />} />
                    <Route path="fuel-watcher" element={<FuelWatcherPage />} />
                    <Route path="support-tickets" element={<SupportTicketsAdminPage />} />
                    <Route path="fuel-overview" element={<FleetFuelOverviewPage />} />
                    <Route path="fuel-analytics" element={<FuelAnalyticsPage />} />
                    <Route path="vehicle-compliance" element={<VehicleCompliancePage vehicles={vehicles} />} />
                    <Route path="party-ledger" element={<PartyLedgerPage />} />
                    <Route path="fuel-raw-data" element={<FuelRawDataPage />} />
                  </Route>

                  {/* Shared Protected Routes (All authenticated users including customers) */}
                  <Route element={<ProtectedRoute allowedRoles={['superadmin', 'dealer', 'customer']} />}>
                    {/* System and Integrations */}
                    <Route path="fuel" element={<FuelAnalyticsPage />} />
                    <Route path="alerts" element={<AlertsAdminPage />} />
                    <Route path="geofences" element={<Navigate to="/dashboard" replace />} />
                    <Route path="routes" element={<Navigate to="/dashboard" replace />} />
                    <Route path="reports" element={<ReportsAdminPage />}>
                      <Route index element={<Navigate to="dashboard" replace />} />
                      <Route path="dashboard" element={null} />
                      <Route path="trip" element={<TripReportPage />} />
                      <Route path="daily-trip" element={<DailyTripReportPage />} />
                      <Route path="distance" element={<DailyDistanceReportPage />} />
                      <Route path="route" element={<RouteHistoryReportPage />} />
                      <Route path="overspeeding" element={<OverspeedingReportPage />} />
                      <Route path="stoppage" element={<StoppageReportPage />} />
                      <Route path="idle" element={<IdleReportPage />} />
                      <Route path="consolidated" element={<ConsolidatedReportPage defaultMode="vehicle" />} />
                      <Route path="fuel-refill" element={<FuelRefillReportPage />} />
                      <Route path="fuel-consumption" element={<FuelConsumptionReportPage />} />
                      <Route path="fuel-theft" element={<FuelTheftReportPage />} />
                      <Route path="fuel-consolidated" element={<FuelReportsPage type="consolidated" />} />
                      <Route path="fuel-graph" element={<div className="flex-1 min-h-0 overflow-y-auto"><FuelAnalyticsPage /></div>} />
                      <Route path="kmpl-mileage" element={<KmplMileageReportPage />} />
                      <Route path="lph-burn-rate" element={<Navigate to="/admin/reports/kmpl-mileage" replace />} />
                      <Route path="individual" element={<IndividualReportPage />} />
                      <Route path="manual-trips" element={<ManualTripsReportPage />} />
                      <Route path="non-sensor-fuel" element={<NonSensorFuelReportPage />} />
                      <Route path="ignition" element={<IgnitionReportPage />} />
                      <Route path="activity" element={<VehicleActivityReportPage />} />
                      <Route path="geofence-transit" element={<GeofenceTransitReportPage />} />
                      <Route path="geofence-two-way" element={<GeofenceTwoWayReportPage />} />
                      <Route path="geofence-one-way" element={<GeofenceOneWayReportPage />} />
                      <Route path="geofence-round-trip" element={<GeofenceRoundTripReportPage />} />
                      <Route path="geofence-single-place" element={<GeofenceSinglePlaceReportPage />} />
                    </Route>
                  </Route>
                </Route>

                {/* These are not strictly /admin paths but act like it, keeping them unprotected or as is based on existing paths */}
                <Route path="renewals" element={<CustomerRenewalsPage />} />
                <Route path="alerts" element={<AlertsPage />} />
                <Route path="support-tickets" element={<SupportTicketsPage vehicles={vehicles} />} />
                <Route path="trips" element={<TripManagerPage />} />
                <Route path="onBoardDevice" element={<OnBoardDevicePage />} />
              </Route>

              {/* Catch-all redirect */}
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

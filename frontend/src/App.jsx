import React, { useState } from 'react';

import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import ProtectedRoute from './components/layout/ProtectedRoute';
import DashboardLayout from './components/layout/DashboardLayout';
import LoginPage from './pages/LoginPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import PrivacyPolicyPage from './pages/PrivacyPolicyPage';
import DashboardPage from './pages/user/DashboardPage';
import VehicleDetailPage from './pages/user/VehicleDetailPage';
import HistoryPage from './pages/user/HistoryPage';
import ReportPage from './pages/user/ReportPage';
import SensorLogsPage from './pages/user/SensorLogsPage';
import TrackingPage from './pages/user/TrackingPage';
import FuelAnalyticsPage from './pages/user/FuelAnalyticsPage';
import FuelRawDataPage from './pages/user/FuelRawDataPage';
import ManualFuelEntryPage from './pages/user/ManualFuelEntryPage';
import DeviceDataPage from './pages/user/DeviceDataPage';
import VehiclesAdminPage from './pages/admin/VehiclesAdminPage';
import OrgsAdminPage from './pages/admin/OrgsAdminPage';
import UsersAdminPage from './pages/admin/UsersAdminPage';
import EditOrganizationPage from './pages/admin/EditOrganizationPage';
import EditOrgAlertsPage from './pages/admin/EditOrgAlertsPage';
import SiteNotificationPage from './pages/admin/SiteNotificationPage';
import OrgTrackAdminPage from './pages/admin/OrgTrackAdminPage';
import GroupsAdminPage from './pages/admin/GroupsAdminPage';
import DevicesAdminPage from './pages/admin/DevicesAdminPage';
import EditVehiclePage from './pages/admin/EditVehiclePage';
import MigrationPage from './pages/admin/MigrationPage';
import AddUserVehiclePage from './pages/admin/AddUserVehiclePage';
import EditCalibratePage from './pages/admin/EditCalibratePage';
import RenameVehiclePage from './pages/admin/RenameVehiclePage';
import DeviceOnboardingPage from './pages/admin/DeviceOnboardingPage';
import OnBoardDevicePage from './pages/admin/OnBoardDevicePage';
import FuelAdminPage from './pages/admin/FuelAdminPage';
import AlertsAdminPage from './pages/admin/AlertsAdminPage';
import GeofencesAdminPage from './pages/admin/GeofencesAdminPage';
import RoutesAdminPage from './pages/admin/RoutesAdminPage';
import ReportsAdminPage from './pages/admin/ReportsAdminPage';
import TripReportPage from './pages/reports/TripReportPage';
import DailyTripReportPage from './pages/reports/DailyTripReportPage';
import DailyDistanceReportPage from './pages/reports/DailyDistanceReportPage';
import RouteHistoryReportPage from './pages/reports/RouteHistoryReportPage';
import OverspeedingReportPage from './pages/reports/OverspeedingReportPage';
import StoppageReportPage from './pages/reports/StoppageReportPage';
import IdleReportPage from './pages/reports/IdleReportPage';
import ConsolidatedReportPage from './pages/reports/ConsolidatedReportPage';
import FuelReportsPage from './pages/reports/FuelReportsPage';
import FuelRefillReportPage from './pages/reports/FuelRefillReportPage';
import FuelTheftReportPage from './pages/reports/FuelTheftReportPage';
import FuelConsumptionReportPage from './pages/reports/FuelConsumptionReportPage';
import KmplMileageReportPage from './pages/reports/KmplMileageReportPage';
import LphBurnRateReportPage from './pages/reports/LphBurnRateReportPage';
import IndividualReportPage from './pages/reports/IndividualReportPage';
import ManualTripsReportPage from './pages/reports/ManualTripsReportPage';
import IgnitionReportPage from './pages/reports/IgnitionReportPage';
import VehicleActivityReportPage from './pages/reports/VehicleActivityReportPage';
import GeofenceTransitReportPage from './pages/reports/GeofenceTransitReportPage';
import GeofenceSinglePlaceReportPage from './pages/reports/GeofenceSinglePlaceReportPage';
import GeofenceOneWayReportPage from './pages/reports/GeofenceOneWayReportPage';
import GeofenceTwoWayReportPage from './pages/reports/GeofenceTwoWayReportPage';
import GeofenceRoundTripReportPage from './pages/reports/GeofenceRoundTripReportPage';
import OrganizationProfilePage from './modules/profile/OrganizationProfilePage';
import DealerProfilePage from './modules/profile/DealerProfilePage';
import DealersDashboardPage from './pages/admin/DealersDashboardPage';
import DealerProfileDetailsPage from './pages/admin/DealerProfileDetailsPage';
import AuditLogsAdminPage from './pages/admin/AuditLogsAdminPage';
import SettingsAdminPage from './pages/admin/SettingsAdminPage';
import BillingAdminPage from './pages/admin/BillingAdminPage';
import AdminRenewalsPage from './pages/admin/AdminRenewalsPage';
import CustomerRenewalsPage from './pages/user/CustomerRenewalsPage';
import AlertsPage from './pages/user/AlertsPage';
import TripManagerPage from './pages/user/TripManagerPage';
import MiningRegistrationsAdminPage from './pages/admin/MiningRegistrationsAdminPage';
import AdminTerminalPage from './pages/admin/AdminTerminalPage';
import ObdTerminalPage from './pages/admin/ObdTerminalPage';
import FuelWatcherPage from './pages/admin/FuelWatcherPage';
import WhatsAppSettingsPage from './pages/admin/WhatsAppSettingsPage';
import CertificateVerifyPage from './pages/CertificateVerifyPage';
import SwitchLoginPage from './pages/admin/SwitchLoginPage';
import FleetFuelOverviewPage from './pages/user/FleetFuelOverviewPage';
import NonSensorFuelGraphPage from './pages/user/NonSensorFuelGraphPage';
import NonSensorFuelReportPage from './pages/reports/NonSensorFuelReportPage';

function App() {
  // Share vehicles state list globally to update the Topbar statistics dynamically
  const [vehicles, setVehicles] = useState([]);

  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <Routes>
            {/* Public authentication and verification routes */}
            <Route path="/switch-login/:userId" element={<SwitchLoginPage />} />
            <Route path="/login" element={<LoginPage />} />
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
                  <Route path="fuel-overview" element={<FleetFuelOverviewPage />} />
                  <Route path="fuel-analytics" element={<FuelAnalyticsPage />} />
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
                    <Route path="kmpl-mileage" element={<KmplMileageReportPage />} />
                    <Route path="lph-burn-rate" element={<LphBurnRateReportPage />} />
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
              <Route path="trips" element={<TripManagerPage />} />
              <Route path="onBoardDevice" element={<OnBoardDevicePage />} />
            </Route>

            {/* Catch-all redirect */}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

import React, { useEffect, useState } from 'react';
import axiosInstance from '../../api/axios';
import FleetCostDashboardTab from '../../components/compliance/FleetCostDashboardTab';
import VehiclesToolkitTab from '../../components/compliance/VehiclesToolkitTab';
import DieselLogTab from '../../components/compliance/DieselLogTab';
import ServiceRepairsTab from '../../components/compliance/ServiceRepairsTab';
import ListsSettingsTab from '../../components/compliance/ListsSettingsTab';
import TripDashboardTab from '../../components/compliance/TripDashboardTab';
import DispatchPlanTab from '../../components/compliance/DispatchPlanTab';
import TripsRegisterTab from '../../components/compliance/TripsRegisterTab';
import TripExpensesTab from '../../components/compliance/TripExpensesTab';
import DriverDashboardTab from '../../components/compliance/DriverDashboardTab';
import DriversMasterTab from '../../components/compliance/DriversMasterTab';
import DriverAttendanceTab from '../../components/compliance/DriverAttendanceTab';
import DriverAdvancesTab from '../../components/compliance/DriverAdvancesTab';
import DriverSalaryTab from '../../components/compliance/DriverSalaryTab';
import TransportCalculatorsTab from '../../components/compliance/TransportCalculatorsTab';
import FleetProfitTab from '../../components/compliance/FleetProfitTab';
import PartyLedgerPage from './PartyLedgerPage';
import { useAuth } from '../../hooks/useAuth';
import { canAccessReport } from '../../utils/licenseUtils';

const API_BASE = import.meta.env.VITE_API_URL || '';

const SUB_MODULES = [
  {
    id: 'expense',
    label: '1. Vehicle Expense & Maintenance',
    subtitle: 'Fleet Cost Dashboard, Vehicles, Diesel Log, Service & Repairs, Tyres, Documents, Other Expenses & P&L',
    defaultTab: 'dashboard',
  },
  {
    id: 'trips',
    label: '2. Trip & Freight Register',
    subtitle: 'Trip Dashboard, Dispatch Plan (Bookings), Trips Register, Trip Expenses, Vehicles & POD Tracking',
    defaultTab: 'trip-dashboard',
  },
  {
    id: 'drivers',
    label: '3. Driver Management',
    subtitle: 'Driver Dashboard, Crew Master, Daily Attendance & Bhatta, Advances & Monthly Salary',
    defaultTab: 'driver-dashboard',
  },
  {
    id: 'party-ledger',
    label: '4. Party Ledger & Payments',
    subtitle: 'Ledger Dashboard, Parties, Freight Bills, Receipts & TDS, Lists & Settings',
    defaultTab: 'ledger-dashboard',
  },
  {
    id: 'calculators',
    label: '5. Calculators & Planners',
    subtitle: 'Trip Cost, Freight Quote, Load & Route Planner, Per-Km Cost, Break-Even & EMI',
    defaultTab: 'calculators',
  },
];

const EXPENSE_TABS = [
  { id: 'dashboard', label: 'Fleet Cost Dashboard' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'diesel', label: 'Diesel Log' },
  { id: 'services', label: 'Service & Repairs' },
  { id: 'tyres', label: 'Tyres' },
  { id: 'documents', label: 'Documents' },
  { id: 'expenditures', label: 'Other Expenses' },
  { id: 'revenues', label: 'Revenues' },
  { id: 'pnl', label: 'Profit & Loss' },
  { id: 'lists', label: 'Lists & Settings' },
];

const TRIP_TABS = [
  { id: 'trip-dashboard', label: 'Trip Dashboard' },
  { id: 'dispatch-plan', label: 'Dispatch Plan' },
  { id: 'trips', label: 'Trips Register' },
  { id: 'trip-expenses', label: 'Trip Expenses' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'lists', label: 'Lists & Settings' },
];

const DRIVER_TABS = [
  { id: 'driver-dashboard', label: 'Driver Dashboard' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'driver-attendance', label: 'Attendance' },
  { id: 'driver-advances', label: 'Advances' },
  { id: 'driver-salary', label: 'Salary' },
  { id: 'lists', label: 'Lists & Settings' },
];

const EXPENSE_CATEGORIES = [
  'Toll',
  'Challan',
  'Driver Allowance',
  'Loading / Unloading',
  'Parking',
  'Repair',
  'Servicing',
  'Spare Parts',
  'Other',
];

function StatusBadge({ status, daysLeft }) {
  const styles = {
    active: 'bg-emerald-100 text-emerald-800',
    expiring_soon: 'bg-amber-100 text-amber-800',
    expired: 'bg-rose-100 text-rose-800',
  };
  let label = status;
  if (status === 'expired') label = 'Renewal date passed';
  else if (status === 'expiring_soon') label = `Renew in ${daysLeft}d`;
  else if (status === 'active') label = 'Valid';

  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${styles[status] || 'bg-slate-100 text-slate-700'}`}>
      {label}
    </span>
  );
}

function TyreStatusBadge({ status }) {
  const styles = {
    'Change soon': 'bg-rose-100 text-rose-800',
    'Check often': 'bg-amber-100 text-amber-800',
    Good: 'bg-emerald-100 text-emerald-800',
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${styles[status] || 'bg-slate-100 text-slate-700'}`}>
      {status || 'Good'}
    </span>
  );
}

export default function VehicleCompliancePage({ vehicles = [] }) {
  const { user } = useAuth();
  const hasModuleAccess =
    vehicles.length === 0 || canAccessReport('/vehicle-compliance', vehicles, user?.role);

  const urlSection = new URLSearchParams(window.location.search).get('section');
  const initialSection = urlSection === 'trips'
    ? 'trips'
    : urlSection === 'drivers'
    ? 'drivers'
    : urlSection === 'party-ledger'
    ? 'party-ledger'
    : urlSection === 'calculators'
    ? 'calculators'
    : 'expense';
  const [activeSection, setActiveSection] = useState(initialSection);
  const [activeTab, setActiveTab] = useState(
    initialSection === 'trips'
      ? 'trip-dashboard'
      : initialSection === 'drivers'
      ? 'driver-dashboard'
      : initialSection === 'calculators'
      ? 'calculators'
      : 'dashboard'
  );

  const switchSection = (sectionId) => {
    const sub = SUB_MODULES.find((s) => s.id === sectionId) || SUB_MODULES[0];
    setActiveSection(sub.id);
    setActiveTab(sub.defaultTab);
    const url = new URL(window.location.href);
    url.searchParams.set('section', sub.id);
    window.history.replaceState({}, '', url.toString());
  };

  const currentSub = SUB_MODULES.find((s) => s.id === activeSection) || SUB_MODULES[0];
  const visibleTabs = activeSection === 'trips' ? TRIP_TABS : activeSection === 'drivers' ? DRIVER_TABS : EXPENSE_TABS;
  const [selectedVehicle, setSelectedVehicle] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [dashboard, setDashboard] = useState(null);
  const [vehiclesSummary, setVehiclesSummary] = useState([]);
  const [dieselLogs, setDieselLogs] = useState([]);
  const [serviceJobs, setServiceJobs] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [tyres, setTyres] = useState([]);
  const [expenditures, setExpenditures] = useState([]);
  const [revenues, setRevenues] = useState([]);
  const [pnlRows, setPnlRows] = useState([]);
  const [profitAnalytics, setProfitAnalytics] = useState(null);
  const [fixedCosts, setFixedCosts] = useState([]);
  const [profitMonths, setProfitMonths] = useState(6);
  const [tripDashboard, setTripDashboard] = useState(null);
  const [dispatchBookings, setDispatchBookings] = useState([]);
  const [trips, setTrips] = useState([]);
  const [tripExpenses, setTripExpenses] = useState([]);
  const [driverDashboard, setDriverDashboard] = useState(null);
  const [driversList, setDriversList] = useState([]);
  const [driverAttendance, setDriverAttendance] = useState([]);
  const [driverAdvances, setDriverAdvances] = useState([]);
  const [driverSalaries, setDriverSalaries] = useState([]);
  const [salaryMonth, setSalaryMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [settings, setSettings] = useState(null);
  const [lists, setLists] = useState(null);
  const [onboarding, setOnboarding] = useState(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(
    () => localStorage.getItem('ft_compliance_onboarding_dismissed') === '1'
  );

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [docForm, setDocForm] = useState({
    vehicle_id: '',
    doc_type: 'Insurance',
    document_number: '',
    provider_or_authority: '',
    issue_date: '',
    valid_months: '12',
    expiry_date: '',
    amount: '',
    alert_days_before: 30,
    notes: '',
    file: null,
  });

  const [tyreForm, setTyreForm] = useState({
    vehicle_id: '',
    position: 'Front left',
    tyre_type: 'New',
    brand_model: '',
    serial_number: '',
    installed_date: new Date().toISOString().slice(0, 10),
    odometer_at_install: '',
    expected_life_km: '90000',
    cost: '',
    notes: '',
    file: null,
  });

  const [expForm, setExpForm] = useState({
    vehicle_id: '',
    expense_date: new Date().toISOString().slice(0, 10),
    category: 'Toll',
    amount: '',
    payment_mode: 'Cash',
    notes: '',
    file: null,
  });

  const [revForm, setRevForm] = useState({
    vehicle_id: '',
    revenue_date: new Date().toISOString().slice(0, 10),
    source: 'Trip / Freight',
    amount: '',
    notes: '',
  });

  const loadConfig = async () => {
    try {
      const [sRes, lRes, oRes] = await Promise.all([
        axiosInstance.get('/api/vehicle-compliance/settings'),
        axiosInstance.get('/api/vehicle-compliance/lists'),
        axiosInstance.get('/api/vehicle-compliance/onboarding-status').catch(() => ({ data: null })),
      ]);
      if (sRes.data?.data) setSettings(sRes.data.data);
      if (lRes.data?.data) setLists(lRes.data.data);
      if (oRes?.data?.data) setOnboarding(oRes.data.data);
    } catch {
      // ignore initial config load error; tab fetch handles error display
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const fetchTabData = async () => {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (selectedVehicle) params.vehicle_id = selectedVehicle;
      if (fromDate) params.from_date = fromDate;
      if (toDate) params.to_date = toDate;

      if (activeTab === 'dashboard') {
        const res = await axiosInstance.get('/api/vehicle-compliance/dashboard', { params });
        setDashboard(res.data?.data || null);
      } else if (activeTab === 'trip-dashboard') {
        const res = await axiosInstance.get('/api/vehicle-compliance/trip-dashboard', { params });
        setTripDashboard(res.data?.data || null);
      } else if (activeTab === 'dispatch-plan') {
        const [bRes, vRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/dispatch-bookings'),
          axiosInstance.get('/api/vehicle-compliance/vehicles-summary', { params }),
        ]);
        setDispatchBookings(bRes.data?.data || []);
        setVehiclesSummary(vRes.data?.data || []);
      } else if (activeTab === 'trips') {
        const [tRes, vRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/trips', { params }),
          axiosInstance.get('/api/vehicle-compliance/vehicles-summary', { params }),
        ]);
        setTrips(tRes.data?.data || []);
        setVehiclesSummary(vRes.data?.data || []);
      } else if (activeTab === 'trip-expenses') {
        const [eRes, tRes, dRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/trip-expenses', { params }),
          axiosInstance.get('/api/vehicle-compliance/trips', { params }),
          axiosInstance.get('/api/vehicle-compliance/trip-dashboard', { params }),
        ]);
        setTripExpenses(eRes.data?.data || []);
        setTrips(tRes.data?.data || []);
        setTripDashboard(dRes.data?.data || null);
      } else if (activeTab === 'vehicles') {
        const res = await axiosInstance.get('/api/vehicle-compliance/vehicles-summary', { params });
        setVehiclesSummary(res.data?.data || []);
      } else if (activeTab === 'diesel') {
        const res = await axiosInstance.get('/api/vehicle-compliance/diesel-logs', { params });
        setDieselLogs(res.data?.data || []);
      } else if (activeTab === 'services') {
        const res = await axiosInstance.get('/api/vehicle-compliance/services', { params });
        setServiceJobs(res.data?.data || []);
      } else if (activeTab === 'documents') {
        const res = await axiosInstance.get('/api/vehicle-compliance/documents', { params });
        setDocuments(res.data?.data || []);
      } else if (activeTab === 'tyres') {
        const res = await axiosInstance.get('/api/vehicle-compliance/tyres', { params });
        setTyres(res.data?.data || []);
      } else if (activeTab === 'expenditures') {
        const res = await axiosInstance.get('/api/vehicle-compliance/expenditures', { params });
        setExpenditures(res.data?.data || []);
      } else if (activeTab === 'revenues') {
        const res = await axiosInstance.get('/api/vehicle-compliance/revenues', { params });
        setRevenues(res.data?.data || []);
      } else if (activeTab === 'pnl') {
        const [pnlRes, analyticsRes, fixedRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/pnl', { params }),
          axiosInstance.get('/api/vehicle-compliance/profit-analytics', {
            params: { vehicle_id: selectedVehicle || undefined, months: profitMonths },
          }),
          axiosInstance.get('/api/vehicle-compliance/fixed-costs', {
            params: { vehicle_id: selectedVehicle || undefined },
          }),
        ]);
        setPnlRows(pnlRes.data?.data || []);
        setProfitAnalytics(analyticsRes.data?.data || null);
        setFixedCosts(fixedRes.data?.data || []);
      } else if (activeTab === 'lists') {
        await loadConfig();
      } else if (activeTab === 'driver-dashboard') {
        const res = await axiosInstance.get('/api/vehicle-compliance/driver-dashboard');
        setDriverDashboard(res.data?.data || null);
      } else if (activeTab === 'drivers') {
        const [dRes, vRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/drivers'),
          axiosInstance.get('/api/vehicle-compliance/vehicles-summary'),
        ]);
        setDriversList(dRes.data?.data || []);
        setVehiclesSummary(vRes.data?.data || []);
      } else if (activeTab === 'driver-attendance') {
        const [aRes, dRes, vRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/driver-attendance', { params }),
          axiosInstance.get('/api/vehicle-compliance/drivers'),
          axiosInstance.get('/api/vehicle-compliance/vehicles-summary'),
        ]);
        setDriverAttendance(aRes.data?.data || []);
        setDriversList(dRes.data?.data || []);
        setVehiclesSummary(vRes.data?.data || []);
      } else if (activeTab === 'driver-advances') {
        const [advRes, dRes] = await Promise.all([
          axiosInstance.get('/api/vehicle-compliance/driver-advances', { params }),
          axiosInstance.get('/api/vehicle-compliance/drivers'),
        ]);
        setDriverAdvances(advRes.data?.data || []);
        setDriversList(dRes.data?.data || []);
      } else if (activeTab === 'driver-salary') {
        const res = await axiosInstance.get('/api/vehicle-compliance/driver-salaries', {
          params: { salary_month: salaryMonth },
        });
        setDriverSalaries(res.data?.data || []);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTabData();
  }, [activeTab, selectedVehicle, fromDate, toDate, salaryMonth]);

  const handleSubmitMultipart = async (endpoint, formObj, resetFn) => {
    setError('');
    try {
      const fd = new FormData();
      Object.entries(formObj).forEach(([k, v]) => {
        if (v !== null && v !== undefined && v !== '') {
          fd.append(k, v);
        }
      });
      await axiosInstance.post(`/api/vehicle-compliance/${endpoint}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      resetFn();
      fetchTabData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save record');
    }
  };

  const handleDelete = async (endpoint, id) => {
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/${endpoint}/${id}`);
      fetchTabData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete record');
    }
  };

  const paperOptions = lists?.paper_types || [
    'Insurance',
    'National permit',
    'State permit',
    'Fitness',
    'PUC',
    'Road tax',
    'Goods authorisation',
  ];

  const tyrePositions = lists?.tyre_positions || [
    'Front left',
    'Front right',
    'Rear 1 left outer',
    'Rear 1 left inner',
    'Rear 1 right inner',
    'Rear 1 right outer',
    'Rear 2 left outer',
    'Rear 2 left inner',
    'Rear 2 right inner',
    'Rear 2 right outer',
    'Spare',
    'Other',
  ];

  const pnlTotals = pnlRows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + Number(r.total_revenue || 0),
      diesel: acc.diesel + Number(r.diesel_cost || 0),
      service: acc.service + Number(r.service_cost || 0),
      compliance: acc.compliance + Number(r.compliance_cost || 0),
      tyres: acc.tyres + Number(r.tyre_cost || 0),
      other: acc.other + Number(r.other_expenditure || 0),
      expense: acc.expense + Number(r.total_expense || 0),
      net: acc.net + Number(r.net_profit || 0),
    }),
    { revenue: 0, diesel: 0, service: 0, compliance: 0, tyres: 0, other: 0, expense: 0, net: 0 }
  );

  if (!hasModuleAccess) {
    return (
      <div className="w-full px-4 sm:px-6 py-10">
        <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Compliance &amp; Fleet P&amp;L</h2>
          <p className="text-sm text-slate-600">
            This module is available on <strong>Standard Plus (Standard Pro)</strong>,{' '}
            <strong>Advanced</strong>, and <strong>Premium</strong> license categories.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 sm:px-6 py-5 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Vehicle Compliance, Maintenance &amp; P&amp;L</h1>
          <p className="text-sm text-slate-500">{currentSub.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedVehicle}
            onChange={(e) => setSelectedVehicle(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="">All Vehicles</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate || v.vehicle_number || v.name || v.id}
              </option>
            ))}
          </select>

          {['diesel', 'services', 'expenditures', 'revenues', 'trips', 'trip-expenses'].includes(activeTab) && (
            <>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                title="From Date"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                title="To Date"
              />
            </>
          )}
        </div>
      </div>

      {/* Sub-module Switcher */}
      <div className="inline-flex flex-wrap gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
        {SUB_MODULES.map((sub) => (
          <button
            key={sub.id}
            type="button"
            onClick={() => switchSection(sub.id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
              activeSection === sub.id
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            {sub.label}
          </button>
        ))}
      </div>

      {/* Getting Started Checklist (shown when setup is incomplete and not dismissed) */}
      {!onboardingDismissed && onboarding && (
        onboarding.fixed_costs_count === 0 ||
        onboarding.drivers_count === 0 ||
        onboarding.parties_count === 0 ||
        onboarding.trips_count === 0
      ) && (
        <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-slate-900">Quick Setup Guide (1-2-3-4)</div>
              <div className="text-xs text-slate-600">
                Complete these one-time steps so your Fleet Profit, Payroll, and Billing run automatically.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('ft_compliance_onboarding_dismissed', '1');
                setOnboardingDismissed(true);
              }}
              className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {[
              {
                done: onboarding.fixed_costs_count > 0,
                label: '1. Add Monthly Fixed Costs',
                sub: 'EMI, Insurance, Permits',
                go: () => { setActiveSection('expense'); setActiveTab('pnl'); },
              },
              {
                done: onboarding.drivers_count > 0,
                label: '2. Add Drivers',
                sub: 'Attendance & Salary',
                go: () => { setActiveSection('drivers'); setActiveTab('drivers'); },
              },
              {
                done: onboarding.parties_count > 0,
                label: '3. Add Parties',
                sub: 'Customers for GST Bills',
                go: () => { setActiveSection('party-ledger'); },
              },
              {
                done: onboarding.trips_count > 0,
                label: '4. Log First Trip / Dispatch',
                sub: 'Freight, LR & POD',
                go: () => { setActiveSection('trips'); setActiveTab('dispatch-plan'); },
              },
            ].map((step, idx) => (
              <button
                key={idx}
                type="button"
                onClick={step.go}
                className={`text-left rounded-lg border p-2.5 transition ${
                  step.done
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-white border-blue-200 hover:border-blue-400 text-slate-800'
                }`}
              >
                <div className="text-xs font-semibold flex items-center justify-between">
                  <span>{step.label}</span>
                  <span>{step.done ? '✓' : '→'}</span>
                </div>
                <div className="text-[11px] opacity-75 mt-0.5">{step.sub}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Active Sub-module Tabs */}
      {activeSection !== 'party-ledger' && activeSection !== 'calculators' && (
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {activeSection === 'party-ledger' && <PartyLedgerPage embedded />}

      {activeSection === 'calculators' && <TransportCalculatorsTab />}

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      {activeTab === 'dashboard' && <FleetCostDashboardTab dashboard={dashboard} loading={loading} />}

      {activeTab === 'vehicles' && (
        <VehiclesToolkitTab
          rows={vehiclesSummary}
          lists={lists || {}}
          settings={settings || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'diesel' && (
        <DieselLogTab
          vehicles={vehicles}
          rows={dieselLogs}
          onSaved={fetchTabData}
          onDelete={(id) => handleDelete('diesel-logs', id)}
          onError={setError}
        />
      )}

      {activeTab === 'services' && (
        <ServiceRepairsTab
          vehicles={vehicles}
          rows={serviceJobs}
          lists={lists || {}}
          onSaved={fetchTabData}
          onDelete={(id) => handleDelete('services', id)}
          onError={setError}
        />
      )}

      {/* TAB: DOCUMENTS */}
      {activeTab === 'documents' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmitMultipart('documents', docForm, () =>
                setDocForm({
                  vehicle_id: '',
                  doc_type: paperOptions[0] || 'Insurance',
                  document_number: '',
                  provider_or_authority: '',
                  issue_date: '',
                  valid_months: '12',
                  expiry_date: '',
                  amount: '',
                  alert_days_before: settings?.papers_due_within_days || 30,
                  notes: '',
                  file: null,
                })
              );
            }}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <h2 className="font-semibold text-slate-800">Add / Renew Vehicle Document</h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <select
                required
                value={docForm.vehicle_id}
                onChange={(e) => setDocForm({ ...docForm, vehicle_id: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Select Vehicle *</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plate || v.name || v.id}</option>
                ))}
              </select>

              <select
                value={docForm.doc_type}
                onChange={(e) => setDocForm({ ...docForm, doc_type: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                {paperOptions.map((dt) => (
                  <option key={dt} value={dt}>{dt}</option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Number / Ref"
                value={docForm.document_number}
                onChange={(e) => setDocForm({ ...docForm, document_number: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="text"
                placeholder="Provider / RTO Authority"
                value={docForm.provider_or_authority}
                onChange={(e) => setDocForm({ ...docForm, provider_or_authority: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <div>
                <label className="block text-xs text-slate-500 mb-1">Renewed On</label>
                <input
                  type="date"
                  value={docForm.issue_date}
                  onChange={(e) => setDocForm({ ...docForm, issue_date: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">Valid (months)</label>
                <input
                  type="number"
                  placeholder="12"
                  value={docForm.valid_months}
                  onChange={(e) => setDocForm({ ...docForm, valid_months: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">Due Date (auto if Renewed + Months set)</label>
                <input
                  type="date"
                  required={!(docForm.issue_date && docForm.valid_months)}
                  value={docForm.expiry_date}
                  onChange={(e) => setDocForm({ ...docForm, expiry_date: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">Paid (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={docForm.amount}
                  onChange={(e) => setDocForm({ ...docForm, amount: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <input
                type="file"
                onChange={(e) => setDocForm({ ...docForm, file: e.target.files?.[0] || null })}
                className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm md:col-span-2"
              />

              <input
                type="text"
                placeholder="Notes"
                value={docForm.notes}
                onChange={(e) => setDocForm({ ...docForm, notes: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm md:col-span-2"
              />
            </div>

            <button
              type="submit"
              className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700"
            >
              Save Document
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="p-3 text-left">Vehicle No.</th>
                  <th className="p-3 text-left">Paper</th>
                  <th className="p-3 text-left">Number / Ref</th>
                  <th className="p-3 text-left">Renewed On</th>
                  <th className="p-3 text-right">Valid (mo)</th>
                  <th className="p-3 text-right">Paid (₹)</th>
                  <th className="p-3 text-left">Due Date</th>
                  <th className="p-3 text-right">Days Left</th>
                  <th className="p-3 text-left">Status</th>
                  <th className="p-3 text-left">File</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="11" className="p-6 text-center text-slate-400">Loading...</td></tr>
                ) : documents.length === 0 ? (
                  <tr><td colSpan="11" className="p-6 text-center text-slate-400">No documents recorded</td></tr>
                ) : (
                  documents.map((d) => (
                    <tr key={d.id} className="border-t border-slate-100">
                      <td className="p-3 font-medium">{d.vehicle_number || d.vehicle_id}</td>
                      <td className="p-3">{d.doc_type}</td>
                      <td className="p-3">{d.document_number || '-'}</td>
                      <td className="p-3">{d.issue_date ? String(d.issue_date).slice(0, 10) : '-'}</td>
                      <td className="p-3 text-right">{d.valid_months ?? '-'}</td>
                      <td className="p-3 text-right">₹{Number(d.amount || 0).toLocaleString('en-IN')}</td>
                      <td className="p-3">{d.expiry_date ? String(d.expiry_date).slice(0, 10) : '-'}</td>
                      <td className="p-3 text-right">{d.days_left ?? '-'}</td>
                      <td className="p-3"><StatusBadge status={d.status} daysLeft={d.days_left} /></td>
                      <td className="p-3">
                        {d.file_url ? (
                          <a href={`${API_BASE}${d.file_url}`} target="_blank" rel="noreferrer" className="text-blue-600 underline text-xs">
                            View
                          </a>
                        ) : '-'}
                      </td>
                      <td className="p-3 text-right">
                        <button onClick={() => handleDelete('documents', d.id)} className="text-rose-600 hover:underline text-xs">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: TYRES */}
      {activeTab === 'tyres' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmitMultipart('tyres', tyreForm, () =>
                setTyreForm({
                  vehicle_id: '',
                  position: tyrePositions[0] || 'Front left',
                  tyre_type: 'New',
                  brand_model: '',
                  serial_number: '',
                  installed_date: new Date().toISOString().slice(0, 10),
                  odometer_at_install: '',
                  expected_life_km: '90000',
                  cost: '',
                  notes: '',
                  file: null,
                })
              );
            }}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <h2 className="font-semibold text-slate-800">Record Tyre Fitment &amp; Lifecycle</h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <select
                required
                value={tyreForm.vehicle_id}
                onChange={(e) => setTyreForm({ ...tyreForm, vehicle_id: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Select Vehicle *</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plate || v.name || v.id}</option>
                ))}
              </select>

              <select
                value={tyreForm.position}
                onChange={(e) => setTyreForm({ ...tyreForm, position: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                {tyrePositions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>

              <select
                value={tyreForm.tyre_type}
                onChange={(e) => setTyreForm({ ...tyreForm, tyre_type: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="New">New</option>
                <option value="Retread">Retread</option>
              </select>

              <input
                type="date"
                required
                value={tyreForm.installed_date}
                onChange={(e) => setTyreForm({ ...tyreForm, installed_date: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                title="Fitted On"
              />

              <input
                type="number"
                placeholder="Fitted at km"
                value={tyreForm.odometer_at_install}
                onChange={(e) => setTyreForm({ ...tyreForm, odometer_at_install: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="number"
                step="0.01"
                placeholder="Price (₹)"
                value={tyreForm.cost}
                onChange={(e) => setTyreForm({ ...tyreForm, cost: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="number"
                placeholder="Expected Life (km)"
                value={tyreForm.expected_life_km}
                onChange={(e) => setTyreForm({ ...tyreForm, expected_life_km: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="text"
                placeholder="Brand / Serial No."
                value={tyreForm.brand_model}
                onChange={(e) => setTyreForm({ ...tyreForm, brand_model: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="file"
                onChange={(e) => setTyreForm({ ...tyreForm, file: e.target.files?.[0] || null })}
                className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm md:col-span-2"
              />

              <input
                type="text"
                placeholder="Notes"
                value={tyreForm.notes}
                onChange={(e) => setTyreForm({ ...tyreForm, notes: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm md:col-span-2"
              />
            </div>
            <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700">
              Save Tyre Record
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Vehicle No.</th>
                  <th className="p-2.5 text-left">Position</th>
                  <th className="p-2.5 text-left">Type</th>
                  <th className="p-2.5 text-left">Fitted On</th>
                  <th className="p-2.5 text-right">Fitted at km</th>
                  <th className="p-2.5 text-right">Price (₹)</th>
                  <th className="p-2.5 text-right">Expected Life</th>
                  <th className="p-2.5 text-right">Km Run</th>
                  <th className="p-2.5 text-right">Life Used</th>
                  <th className="p-2.5 text-right">Km Left</th>
                  <th className="p-2.5 text-right">₹ / km</th>
                  <th className="p-2.5 text-left">Status</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {tyres.length === 0 ? (
                  <tr><td colSpan="13" className="p-6 text-center text-slate-400">No tyre records</td></tr>
                ) : (
                  tyres.map((t) => (
                    <tr key={t.id} className="border-t border-slate-100">
                      <td className="p-2.5 font-medium">{t.vehicle_number || t.vehicle_id}</td>
                      <td className="p-2.5">{t.position}</td>
                      <td className="p-2.5">{t.tyre_type || 'New'}</td>
                      <td className="p-2.5">{t.installed_date ? String(t.installed_date).slice(0, 10) : '-'}</td>
                      <td className="p-2.5 text-right">{t.odometer_at_install ? Number(t.odometer_at_install).toLocaleString('en-IN') : '-'}</td>
                      <td className="p-2.5 text-right">₹{Number(t.cost || 0).toLocaleString('en-IN')}</td>
                      <td className="p-2.5 text-right">{Number(t.expected_life_km || 0).toLocaleString('en-IN')}</td>
                      <td className="p-2.5 text-right">{t.km_run !== null ? Number(t.km_run).toLocaleString('en-IN') : '-'}</td>
                      <td className="p-2.5 text-right font-medium">{t.life_used_pct !== null ? `${t.life_used_pct}%` : '-'}</td>
                      <td className="p-2.5 text-right">{t.km_left !== null ? Number(t.km_left).toLocaleString('en-IN') : '-'}</td>
                      <td className="p-2.5 text-right">{t.cost_per_km !== null ? `₹${t.cost_per_km}` : '-'}</td>
                      <td className="p-2.5"><TyreStatusBadge status={t.status} /></td>
                      <td className="p-2.5 text-right">
                        <button onClick={() => handleDelete('tyres', t.id)} className="text-rose-600 hover:underline">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: OTHER EXPENDITURES */}
      {activeTab === 'expenditures' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmitMultipart('expenditures', expForm, () =>
                setExpForm({
                  vehicle_id: '',
                  expense_date: new Date().toISOString().slice(0, 10),
                  category: 'Toll',
                  amount: '',
                  payment_mode: 'Cash',
                  notes: '',
                  file: null,
                })
              );
            }}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <h2 className="font-semibold text-slate-800">Log Other Vehicle Expenditure (Toll, Challan, Allowance, etc.)</h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <select
                required
                value={expForm.vehicle_id}
                onChange={(e) => setExpForm({ ...expForm, vehicle_id: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Select Vehicle *</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plate || v.name || v.id}</option>
                ))}
              </select>

              <input
                type="date"
                required
                value={expForm.expense_date}
                onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <input
                type="number"
                step="0.01"
                required
                placeholder="Amount (₹) *"
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <select
                value={expForm.payment_mode}
                onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Card">Card</option>
                <option value="FASTag">FASTag</option>
              </select>

              <input
                type="file"
                onChange={(e) => setExpForm({ ...expForm, file: e.target.files?.[0] || null })}
                className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
              />

              <input
                type="text"
                placeholder="Notes"
                value={expForm.notes}
                onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm md:col-span-2"
              />
            </div>
            <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700">
              Save Expenditure
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Date</th>
                  <th className="p-3 text-left">Vehicle</th>
                  <th className="p-3 text-left">Category</th>
                  <th className="p-3 text-left">Mode</th>
                  <th className="p-3 text-right">Amount</th>
                  <th className="p-3 text-left">Notes</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {expenditures.length === 0 ? (
                  <tr><td colSpan="7" className="p-6 text-center text-slate-400">No expenditures recorded</td></tr>
                ) : (
                  expenditures.map((ex) => (
                    <tr key={ex.id} className="border-t border-slate-100">
                      <td className="p-3">{ex.expense_date ? String(ex.expense_date).slice(0, 10) : '-'}</td>
                      <td className="p-3 font-medium">{ex.vehicle_number || ex.vehicle_id}</td>
                      <td className="p-3">{ex.category}</td>
                      <td className="p-3">{ex.payment_mode || '-'}</td>
                      <td className="p-3 text-right font-medium">₹{Number(ex.amount || 0).toLocaleString('en-IN')}</td>
                      <td className="p-3">{ex.notes || '-'}</td>
                      <td className="p-3 text-right">
                        <button onClick={() => handleDelete('expenditures', ex.id)} className="text-rose-600 hover:underline text-xs">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: REVENUES */}
      {activeTab === 'revenues' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              try {
                await axiosInstance.post('/api/vehicle-compliance/revenues', revForm);
                setRevForm({
                  vehicle_id: '',
                  revenue_date: new Date().toISOString().slice(0, 10),
                  source: 'Trip / Freight',
                  amount: '',
                  notes: '',
                });
                fetchTabData();
              } catch (err) {
                setError(err.response?.data?.message || 'Failed to save revenue');
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <h2 className="font-semibold text-slate-800">Log Vehicle Revenue</h2>
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Note: Trip freight from <strong>2. Trip &amp; Freight Register</strong> is already included in Profit &amp; Loss automatically. Use this tab only for extra / non-trip income (e.g. ad-hoc hire, scrap sale) to avoid double-counting.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <select
                required
                value={revForm.vehicle_id}
                onChange={(e) => setRevForm({ ...revForm, vehicle_id: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Select Vehicle *</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plate || v.name || v.id}</option>
                ))}
              </select>

              <input
                type="date"
                required
                value={revForm.revenue_date}
                onChange={(e) => setRevForm({ ...revForm, revenue_date: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="text"
                required
                placeholder="Source (e.g. Trip / Freight)"
                value={revForm.source}
                onChange={(e) => setRevForm({ ...revForm, source: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="number"
                step="0.01"
                required
                placeholder="Amount (₹) *"
                value={revForm.amount}
                onChange={(e) => setRevForm({ ...revForm, amount: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

              <input
                type="text"
                placeholder="Notes"
                value={revForm.notes}
                onChange={(e) => setRevForm({ ...revForm, notes: e.target.value })}
                className="border border-slate-300 rounded-lg px-3 py-2 text-sm md:col-span-4"
              />
            </div>
            <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700">
              Save Revenue
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Date</th>
                  <th className="p-3 text-left">Vehicle</th>
                  <th className="p-3 text-left">Source</th>
                  <th className="p-3 text-right">Amount</th>
                  <th className="p-3 text-left">Notes</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {revenues.length === 0 ? (
                  <tr><td colSpan="6" className="p-6 text-center text-slate-400">No revenues recorded</td></tr>
                ) : (
                  revenues.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="p-3">{r.revenue_date ? String(r.revenue_date).slice(0, 10) : '-'}</td>
                      <td className="p-3 font-medium">{r.vehicle_number || r.vehicle_id}</td>
                      <td className="p-3">{r.source}</td>
                      <td className="p-3 text-right font-medium text-emerald-700">₹{Number(r.amount || 0).toLocaleString('en-IN')}</td>
                      <td className="p-3">{r.notes || '-'}</td>
                      <td className="p-3 text-right">
                        <button onClick={() => handleDelete('revenues', r.id)} className="text-rose-600 hover:underline text-xs">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: PROFIT & LOSS (Upgraded with Fixed Costs, Profit/km, Margin Target & Heatmap) */}
      {activeTab === 'pnl' && (
        <FleetProfitTab
          analytics={profitAnalytics}
          fixedCosts={fixedCosts}
          pnlRows={pnlRows}
          pnlTotals={pnlTotals}
          vehicles={vehicles}
          selectedVehicleId={selectedVehicle}
          monthsWindow={profitMonths}
          fromDate={fromDate}
          toDate={toDate}
          onFromDateChange={setFromDate}
          onToDateChange={setToDate}
          onMonthsChange={async (m) => {
            setProfitMonths(m);
            try {
              const res = await axiosInstance.get('/api/vehicle-compliance/profit-analytics', {
                params: { vehicle_id: selectedVehicle || undefined, months: m },
              });
              setProfitAnalytics(res.data?.data || null);
            } catch (err) {
              setError(err.response?.data?.message || 'Failed to load profit analytics');
            }
          }}
          onRefresh={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'lists' && (
        <ListsSettingsTab
          settings={settings}
          lists={lists}
          onSaved={() => {
            loadConfig();
            fetchTabData();
          }}
          onError={setError}
        />
      )}

      {activeTab === 'trip-dashboard' && (
        <TripDashboardTab dashboard={tripDashboard} loading={loading} />
      )}

      {activeTab === 'dispatch-plan' && (
        <DispatchPlanTab
          rows={dispatchBookings}
          vehicles={vehiclesSummary}
          selectedVehicleId={selectedVehicle}
          onSaved={fetchTabData}
          onConverted={() => setActiveTab('trips')}
          onError={setError}
        />
      )}

      {activeTab === 'trips' && (
        <TripsRegisterTab
          rows={trips}
          vehicles={vehiclesSummary}
          selectedVehicleId={selectedVehicle}
          settings={settings || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'trip-expenses' && (
        <TripExpensesTab
          rows={tripExpenses}
          trips={trips}
          summary={tripDashboard?.tripExpensesSummary || {}}
          lists={lists || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'driver-dashboard' && (
        <DriverDashboardTab dashboard={driverDashboard} loading={loading} />
      )}

      {activeTab === 'drivers' && (
        <DriversMasterTab
          rows={driversList}
          vehicles={vehiclesSummary}
          lists={lists || {}}
          settings={settings || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'driver-attendance' && (
        <DriverAttendanceTab
          rows={driverAttendance}
          drivers={driversList}
          vehicles={vehiclesSummary}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'driver-advances' && (
        <DriverAdvancesTab
          rows={driverAdvances}
          drivers={driversList}
          lists={lists || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}

      {activeTab === 'driver-salary' && (
        <DriverSalaryTab
          rows={driverSalaries}
          salaryMonth={salaryMonth}
          onMonthChange={setSalaryMonth}
          lists={lists || {}}
          onSaved={fetchTabData}
          onError={setError}
        />
      )}
    </div>
  );
}

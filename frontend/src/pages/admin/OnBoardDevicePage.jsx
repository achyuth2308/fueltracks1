import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { Cpu, ArrowLeft, Save, Loader2, Home, ChevronRight, ChevronDown, ChevronUp, CheckCircle, AlertTriangle, AlertCircle, Eye, EyeOff, Upload, FileUp, Shield, FileSpreadsheet, Download, Plus, X, Trash2 } from 'lucide-react';
import { adminApi } from '../../api/axios';
import * as vehicleApi from '../../api/vehicleApi';
import { getDeviceQuota, createOrg } from '../../api/adminApi';
import { useAuth } from '../../hooks/useAuth';
import ExcelBulkUploadModal from '../../components/ExcelBulkUploadModal';
import AddGroupModal from '../../components/modals/AddGroupModal';
import AddUserModal from '../../components/modals/AddUserModal';
import { generateVehicleOnboardingTemplate } from '../../utils/excelTemplateGenerator';
import SearchableSelect from '../../components/ui/SearchableSelect';
import ComboboxInput from '../../components/ui/ComboboxInput';

// Device types in ascending order based on port numbers (5000 -> 5012)
const DEVICE_TYPE_OPTIONS = [
  { value: 'BSTPL', label: 'BSTPL - BSTPL-17 (5000)' },
  { value: 'AIS140', label: 'TrackNow - AIS140 (5001)' },
  { value: 'CONCOX', label: 'CONCOX - V5/GT800 (5002)' },
  { value: 'AIS140 V2', label: 'VAMO - AIS140 V2 (5003)' },
  { value: 'VOLTY', label: 'VOLTY - AIS140 (5004)' },
  { value: 'FMB 920', label: 'Teltonika - FMB 920 (5005)' },
  { value: 'PT06', label: 'PT06 - Binary (5006)' },
  { value: 'EC08', label: 'EC08 - GT06 (5007)' },
  { value: 'PN02', label: 'PN02 - Binary (5008)' },
  { value: 'V5 4G', label: 'CONCOX - V5 4G (5009)' },
  { value: 'BSTPL-17IS', label: 'BSTPL - BSTPL-17IS (5010)' },
  { value: 'VOLTYFUEL', label: 'TranSync - NAV 140 (5011)' },
  { value: 'APMK', label: 'APM - APM (5012)' },
  { value: 'B20', label: 'B20 - OBD-II Diagnostics (5013)' },
  { value: 'PET_TRACKER', label: 'ZX303 - Pet Tracker (5014)' },
  { value: 'EC401', label: 'Atlanta - EC401 (5015)' },
];

const LICENCE_TYPE_OPTIONS = [
  { value: 'Basic', label: 'Standard' },
  { value: 'Starter', label: 'Standard Pro' },
  { value: 'Advanced', label: 'Advanced' },
  { value: 'Premium', label: 'Premium' },
];

const VEHICLE_TYPE_OPTIONS = [
  { value: 'Truck', label: 'Truck' },
  { value: 'Car', label: 'Car' },
  { value: 'Van', label: 'Van' },
  { value: 'Bus', label: 'Bus' },
  { value: 'Auto', label: 'Auto' },
  { value: 'Scooty', label: 'Scooty' },
  { value: 'Motorcycle', label: 'Motorcycle' },
  { value: 'Tractor', label: 'Tractor' },
  { value: 'JCB', label: 'JCB' },
  { value: 'Crane', label: 'Crane' },
  { value: 'Ambulance', label: 'Ambulance' },
  { value: 'Pickup', label: 'Pickup' },
  { value: 'Borewell', label: 'Borewell' },
  { value: 'Tanker', label: 'Tanker' },
  { value: 'Tipper', label: 'Tipper' },
  { value: 'Bull', label: 'Bull' },
];

const OnBoardDevicePage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isDealer = user?.role === 'dealer';
  const isSuperAdmin = user?.role === 'superadmin';

  // Quick Modal States
  const [isAddGroupOpen, setIsAddGroupOpen] = useState(false);
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [isAddOrgOpen, setIsAddOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgType, setNewOrgType] = useState('company');
  const [orgCreating, setOrgCreating] = useState(false);

  // Step management
  const [step, setStep] = useState(1);
  const [isExcelModalOpen, setIsExcelModalOpen] = useState(false);

  // Pre-table state (Step 1)
  const [licenceType, setLicenceType] = useState('Basic');
  const [numDevices, setNumDevices] = useState('');

  // Quota state (for dealers)
  const [quota, setQuota] = useState(null);
  const [quotaLoading, setQuotaLoading] = useState(false);

  // Step 2 state
  const [userType, setUserType] = useState('new'); // 'new' | 'existing'
  const [deviceEntryMode, setDeviceEntryMode] = useState('details'); // 'upload' | 'details'

  const [newUser, setNewUser] = useState({ name: '', phone: '', location: '', email: '', username: '', password: '', aadhar: '', existingGroupId: '' });
  const [existingUserSelection, setExistingUserSelection] = useState({ userId: '', groupId: '', additionalGroupId: '', orgId: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const isPasswordError = passwordTouched && newUser.password.length > 0 && newUser.password.length < 6;

  const [users, setUsers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [orgs, setOrgs] = useState([]);

  const [usernameTouched, setUsernameTouched] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const isUsernameExists = useMemo(() => {
    if (!usernameTouched || !newUser.username?.trim()) return false;
    const clean = newUser.username.trim().toLowerCase();
    return users.some(u => (u.username || '').trim().toLowerCase() === clean);
  }, [usernameTouched, newUser.username, users]);

  const isEmailExists = useMemo(() => {
    if (!emailTouched || !newUser.email?.trim()) return false;
    const clean = newUser.email.trim().toLowerCase();
    return users.some(u => (u.email || '').trim().toLowerCase() === clean);
  }, [emailTouched, newUser.email, users]);

  // Whitelist: strictly API integration groups only for secondary group assignment
  const apiIntegrationGroups = useMemo(() => {
    const allowed = ['minestamilnadu', 'paddyap', 'telangana_civil_supplies'];
    return groups.filter(g => {
      const cleanName = String(g.name || '').trim().toLowerCase().replace(/\s+/g, '_');
      return allowed.some(a => cleanName === a || cleanName === a.replace(/_/g, ''));
    });
  }, [groups]);

  const handleExistingUserChange = (selectedUserId) => {
    if (!selectedUserId) {
      setExistingUserSelection({ userId: '', groupId: '', orgId: '' });
      return;
    }

    const selectedUser = users.find(u => String(u.id) === String(selectedUserId));
    let autoGroupId = '';

    // 1. Try to find group from selectedUser.groups (joined array from backend)
    if (selectedUser?.groups && Array.isArray(selectedUser.groups) && selectedUser.groups.length > 0) {
      autoGroupId = selectedUser.groups[0].id;
    }

    // 2. If not found, match group name with user's name or username (e.g. "SRISAIMANIKANTABOREWELL:VAM")
    if (!autoGroupId && selectedUser && groups.length > 0) {
      const uName = (selectedUser.name || '').toLowerCase().trim();
      const uUsername = (selectedUser.username || '').toLowerCase().trim();
      const match = groups.find(g => {
        const gName = (g.name || '').toLowerCase().trim();
        return (uName && gName.includes(uName)) || (uUsername && gName.includes(uUsername));
      });
      if (match) {
        autoGroupId = match.id;
      }
    }

    // 3. Fallback: If user belongs to an org, check if there's a group in that org
    const userOrgId = selectedUser?.org_id || selectedUser?.orgId || '';
    if (!autoGroupId && userOrgId && groups.length > 0) {
      const orgGroup = groups.find(g => g.org_id === userOrgId || g.orgId === userOrgId);
      if (orgGroup) {
        autoGroupId = orgGroup.id;
      }
    }

    // Auto-select Organization matching user's org_id, org_name, or username
    let autoOrgId = userOrgId || '';
    if (!autoOrgId && selectedUser && orgs.length > 0) {
      const uUsername = (selectedUser.username || '').toLowerCase().trim();
      const uName = (selectedUser.name || '').toLowerCase().trim();
      const uOrgName = (selectedUser.org_name || '').toLowerCase().trim();
      const matchOrg = orgs.find(o => {
        const oName = (o.name || '').toLowerCase().trim();
        return (uOrgName && oName === uOrgName) || (uUsername && oName === uUsername) || (uName && oName === uName);
      });
      if (matchOrg) {
        autoOrgId = matchOrg.id;
      }
    }

    setExistingUserSelection(prev => ({
      ...prev,
      userId: selectedUserId,
      groupId: autoGroupId || '',
      orgId: autoOrgId || '',
      additionalGroupId: prev.additionalGroupId || ''
    }));
  };

  const [devices, setDevices] = useState([]);
  const [expandedRows, setExpandedRows] = useState({});
  const [imeiStatus, setImeiStatus] = useState({});
  const [imeiErrorMsg, setImeiErrorMsg] = useState({});
  const imeiDebounceTimers = useRef({});
  const [knownImeis, setKnownImeis] = useState(new Set());
  const knownImeisRef = useRef(new Set());

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);

  const handleDownloadTemplate = () => {
    const templateData = [{
      'VLTD SLNO': '',
      'Device Type (VOLTY/AIS140/CONCOX/AIS140V2/FMB 920)': '',
      'Vehicle Id': '',
      'Vehicle Name': '',
      'Registration No': '',
      'Vehicle Model': '',
      'Vehicle Type': '',
      'ICCID': '',
      'GPS SIMNO 1': '',
      'GPS SIMNO 2': '',
      'Odo Distance': '',
      'Vehicle Voltage': '',
      'Timezone': '',
      'Ignition Detection (ENGINE ON STATUS WITH IGNITION/IGNITION + VOLTAGE/VOLTAGE)': '',
      'Service Engineer': '',
      'Service Engineer Mobno': '',
      'Salesman': '',
      'Salesman Mobno': '',
      'Ticket Id': '',
      'Sensor No': ''
    }];
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.writeFile(wb, "Device_Upload_Template.xlsx");
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      setSelectedFile(e.target.files[0]);
    }
  };

  const handleImportExcel = () => {
    if (!selectedFile) {
      setError('Please choose a file to upload first.');
      return;
    }
    setError('');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json(worksheet);

        if (!json || json.length === 0) {
          setError('The uploaded Excel file is empty.');
          return;
        }

        const prefix = licenceType === 'Starter' ? 'ST' : licenceType === 'Basic' ? 'BC' : licenceType === 'Advanced' ? 'AD' : 'EN';

        const newDevices = json.map((row, idx) => {
          let rawImei = String(row['VLTD SLNO'] || row['Device ID / IMEI'] || row['Device ID(IMEI)'] || row['Device Id'] || row['IMEI'] || '').trim();
          if (rawImei.includes('e+') || rawImei.includes('E+')) {
            try { rawImei = BigInt(Number(rawImei)).toString(); } catch (e) {}
          }
          const cleanImei = rawImei.replace(/\D/g, '').slice(0, 15);
          return {
            id: Date.now() + idx,
            licenceId: `${prefix}6A1FE9FC0E${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
            deviceId: cleanImei,
            deviceType: String(row['Device Type'] || row['Device Type (VOLTY/AIS140/CONCOX/AIS140V2/FMB 920)'] || row['Device Type (VOLTY/BSTPL/AS140/CONCOX/AIS140V2/FMB 920)'] || row['Device Type (BSTPL/AS140/AIS140V2/CONCOX/VOLTY/FMB 920)'] || row['Device Type (BSTPL/AS140/AIS140V2/CONCOX/VOLTY)'] || row['Device Type (BSTPL/AS140/AIS140V2/CONCOX)'] || 'VOLTY').trim(),
            vehicleId: String(row['Vehicle Id'] || '').trim(),
            vehicleName: String(row['Vehicle Name'] || '').trim(),
            registrationNo: String(row['Registration No'] || '').trim(),
            vehicleModel: String(row['Vehicle Model'] || '').trim(),
            vehicleTypeSelect: String(row['Vehicle Type'] || '').trim(),
            gpsSimNo: String(row['GPS SIMNO 1'] || row['GPS Sim No'] || '').trim(),
            gpsSimNo2: String(row['GPS SIMNO 2'] || '').trim(),
            odoDistance: String(row['Odo Distance'] || '').trim(),
            serviceEngineer: String(row['Service Engineer'] || '').trim(),
            serviceEngineerMob: String(row['Service Engineer Mobno'] || '').trim(),
            salesman: String(row['Salesman'] || '').trim(),
            salesmanMob: String(row['Salesman Mobno'] || '').trim(),
            ticketId: String(row['Ticket Id'] || '').trim(),
            sensorNo: String(row['Sensor No'] || '').trim(),
            iccid: String(row['ICCID'] || '').trim(),
            vehicleVoltage: String(row['Vehicle Voltage'] || '').trim(),
            timezone: String(row['Timezone'] || '').trim(),
            ignitionDetection: String(row['Ignition Detection'] || row['Ignition Detection (ENGINE ON STATUS WITH IGNITION/IGNITION + VOLTAGE/VOLTAGE)'] || 'ENGINE ON STATUS WITH IGNITION').trim(),
          };
        });

        const invalidExcelRows = newDevices.filter(d => !d.deviceId || d.deviceId.length !== 15);
        if (invalidExcelRows.length > 0) {
          setError(`Excel contains ${invalidExcelRows.length} device(s) with invalid IMEI. IMEI must be exactly 15 digits compulsory.`);
        }

        setDevices(newDevices);
        setDeviceEntryMode('details');
        setMessage(`Successfully imported ${newDevices.length} devices.`);
        setTimeout(() => setMessage(''), 3000);
      } catch (err) {
        setError('Failed to parse the Excel file. Please ensure it matches the template.');
      }
    };
    reader.readAsArrayBuffer(selectedFile);
  };

  const loadKnownImeis = async () => {
    try {
      const set = new Set();
      // 1. Fetch from vehicles API (only active vehicles currently bound to a device)
      try {
        const vRes = await vehicleApi.getVehicles();
        const vList = vRes?.data || (Array.isArray(vRes) ? vRes : []);
        vList.forEach(v => {
          if (v.is_active === false) return;
          const i1 = String(v.imei || '').trim();
          const i2 = String(v.device_id || '').trim();
          const i3 = String(v.metadata?.imei || v.metadata?.vlttdSlno || '').trim();
          if (i1 && i1.length === 15) set.add(i1);
          if (i2 && i2.length === 15) set.add(i2);
          if (i3 && i3.length === 15) set.add(i3);
        });
      } catch (e) {
        console.warn('[OnBoard] Vehicles load error for IMEI check:', e);
      }

      // 2. Fetch from devices API (only devices that are already bound to an active vehicle)
      try {
        const dRes = await adminApi.getDevices?.();
        const dList = dRes?.data || (Array.isArray(dRes) ? dRes : []);
        dList.forEach(d => {
          // Only treat as occupied if device is actively bound to a vehicle
          if (d.vehicle_uuid || d.vehicle_name) {
            const i1 = String(d.device_id || '').trim();
            const i2 = String(d.imei || '').trim();
            if (i1 && i1.length === 15) set.add(i1);
            if (i2 && i2.length === 15) set.add(i2);
          }
        });
      } catch (e) {
        console.warn('[OnBoard] Devices load error for IMEI check:', e);
      }

      knownImeisRef.current = set;
      setKnownImeis(set);
    } catch (err) {
      console.error('[OnBoard] Failed to preload IMEIs:', err);
    }
  };

  useEffect(() => {
    // Load groups immediately for initial view; defer heavier dropdowns/IMEI list so page opens instantly
    adminApi.getGroups?.().then(res => setGroups(res.data)).catch(console.error);
    const timer = setTimeout(() => {
      adminApi.getOrgs?.().then(res => setOrgs(res.data)).catch(console.error);
      adminApi.getUsers?.().then(res => setUsers(res.data)).catch(console.error);
      loadKnownImeis();
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  // Fetch quota for dealer users when licenceType changes
  useEffect(() => {
    if (!isDealer) return;
    setQuotaLoading(true);
    getDeviceQuota()
      .then(res => { if (res.success) setQuota(res.data); })
      .catch(console.error)
      .finally(() => setQuotaLoading(false));
  }, [licenceType, isDealer]);

  const handleStep1Submit = () => {
    const qty = parseInt(numDevices);
    if (!qty || qty < 1) {
      setError('Please enter a valid quantity.');
      return;
    }

    // Quota check for dealers
    if (isDealer && quota) {
      const available = quota.available?.[licenceType] ?? 0;
      if (qty > available) {
        const tierLabel = LICENCE_TYPE_OPTIONS.find(o => o.value === licenceType)?.label || licenceType;
        setError(`You only have ${available} available device slot(s) for the "${tierLabel}" tier. Please contact your administrator to increase the limit.`);
        return;
      }
    }

    setError('');

    // Generate rows
    const newRows = [];
    const prefix = licenceType === 'Starter' ? 'ST' : licenceType === 'Basic' ? 'BC' : licenceType === 'Advanced' ? 'AD' : 'EN';
    for (let i = 0; i < qty; i++) {
      newRows.push({
        id: Date.now() + i,
        licenceId: `${prefix}6A1FE9FC0E${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
        deviceId: '',
        deviceType: '',
        vehicleId: '',
        vehicleName: '',
        vehicleTypeSelect: '',
        gpsSimNo: '',
        gpsSimNo2: '',
        odoDistance: '',
        serviceEngineer: '',
        salesman: '',
        supportPerson: '',
        ticketId: '',
        sensorNo: ''
      });
    }
    setDevices(newRows);
    setStep(2);
  };

  const checkImeiExists = async (imei, idx, currentDevices = devices) => {
    if (!imei || imei.length !== 15) {
      setImeiStatus(prev => ({ ...prev, [idx]: null }));
      setImeiErrorMsg(prev => ({ ...prev, [idx]: null }));
      return;
    }

    // 1. Check duplicate within current form rows
    const duplicateInForm = currentDevices.some((d, dIdx) => dIdx !== idx && String(d.deviceId || '').trim() === imei);
    if (duplicateInForm) {
      setImeiStatus(prev => ({ ...prev, [idx]: 'exists' }));
      setImeiErrorMsg(prev => ({ ...prev, [idx]: 'IMEI already entered in another row' }));
      return;
    }

    setImeiStatus(prev => ({ ...prev, [idx]: 'checking' }));
    setImeiErrorMsg(prev => ({ ...prev, [idx]: null }));

    try {
      const res = await adminApi.lookupImei(imei);
      // ONLY reject if the device is explicitly assigned to an active vehicle
      const isAlreadyAssigned = Boolean(
        res && res.success && res.data && res.data.is_assigned === true
      );

      if (isAlreadyAssigned) {
        setImeiStatus(prev => ({ ...prev, [idx]: 'exists' }));
        setImeiErrorMsg(prev => ({ ...prev, [idx]: 'IMEI already assigned to an existing vehicle' }));
      } else {
        // Device is available for onboarding (either brand new or in hardware stock)
        setImeiStatus(prev => ({ ...prev, [idx]: 'ok' }));
        setImeiErrorMsg(prev => ({ ...prev, [idx]: null }));

        // If the device is from hardware stock inventory, auto-fill details to assist the user
        if (res && res.success && res.data) {
          const inv = res.data;
          setDevices(prev => {
            const next = [...prev];
            if (next[idx]) {
              const row = { ...next[idx] };
              if (inv.device_model && (!row.deviceType || row.deviceType === 'VOLTY')) {
                row.deviceType = inv.device_model;
              }
              if (inv.sim_no && !row.gpsSimNo) {
                row.gpsSimNo = inv.sim_no;
              }
              if (inv.iccid && !row.iccid) {
                row.iccid = inv.iccid;
              }
              next[idx] = row;
            }
            return next;
          });
        }
      }
    } catch (err) {
      // If server lookup returns 404 or fails, do not block the user
      setImeiStatus(prev => ({ ...prev, [idx]: 'ok' }));
      setImeiErrorMsg(prev => ({ ...prev, [idx]: null }));
    }
  };

  const updateDevice = (index, field, value) => {
    // Strict IMEI Enforcement: numeric digits only, max 15
    if (field === 'deviceId') {
      value = String(value || '').replace(/\D/g, '').slice(0, 15);
    }

    setDevices(prev => {
      return prev.map((item, i) => {
        if (i !== index) return item;
        const nextItem = { ...item, [field]: value };
        if (field === 'vehicleId') {
          if (!nextItem.vehicleName || nextItem.vehicleName === item.vehicleId) {
            nextItem.vehicleName = value;
          }
        }
        return nextItem;
      });
    });

    if (field === 'deviceId') {
      if (imeiDebounceTimers.current[index]) {
        clearTimeout(imeiDebounceTimers.current[index]);
      }
      if (value.length === 15) {
        // 1. Instant check for duplicates in other rows
        const duplicateInForm = devices.some((d, dIdx) => dIdx !== index && String(d.deviceId || '').trim() === value);
        if (duplicateInForm) {
          setImeiStatus(prev => ({ ...prev, [index]: 'exists' }));
          setImeiErrorMsg(prev => ({ ...prev, [index]: 'IMEI already entered in another row' }));
          return;
        }

        // 2. Query server for verification and auto-fill
        setImeiStatus(prev => ({ ...prev, [index]: 'checking' }));
        imeiDebounceTimers.current[index] = setTimeout(() => {
          checkImeiExists(value, index);
        }, 150);
      } else {
        setImeiStatus(prev => ({ ...prev, [index]: null }));
        setImeiErrorMsg(prev => ({ ...prev, [index]: null }));
      }
    }
  };

  const toggleRowExpansion = (index) => {
    setExpandedRows(prev => ({
      ...prev,
      [index]: !prev[index]
    }));
  };

  const handleRemoveRow = (removeIdx) => {
    if (devices.length === 1) {
      if (window.confirm('Remove this device row?')) {
        setDevices([]);
        setImeiStatus({});
        setImeiErrorMsg({});
        setExpandedRows({});
      }
      return;
    }

    setDevices(prev => prev.filter((_, i) => i !== removeIdx));

    // Shift per-row state
    setImeiStatus(prev => {
      const next = {};
      Object.keys(prev).forEach(kStr => {
        const k = Number(kStr);
        if (k < removeIdx) next[k] = prev[k];
        else if (k > removeIdx) next[k - 1] = prev[k];
      });
      return next;
    });

    setImeiErrorMsg(prev => {
      const next = {};
      Object.keys(prev).forEach(kStr => {
        const k = Number(kStr);
        if (k < removeIdx) next[k] = prev[k];
        else if (k > removeIdx) next[k - 1] = prev[k];
      });
      return next;
    });

    setExpandedRows(prev => {
      const next = {};
      Object.keys(prev).forEach(kStr => {
        const k = Number(kStr);
        if (k < removeIdx) next[k] = prev[k];
        else if (k > removeIdx) next[k - 1] = prev[k];
      });
      return next;
    });
  };

  const handleAddRow = () => {
    const prefix = licenceType === 'Starter' ? 'ST' : licenceType === 'Basic' ? 'BC' : licenceType === 'Advanced' ? 'AD' : 'EN';
    const newRow = {
      id: Date.now() + devices.length,
      licenceId: `${prefix}6A1FE9FC0E${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
      deviceId: '',
      deviceType: '',
      vehicleId: '',
      vehicleName: '',
      vehicleTypeSelect: '',
      gpsSimNo: '',
      odoDistance: '',
      serviceEngineer: '',
      salesman: '',
      supportPerson: '',
      ticketId: '',
      sensorNo: ''
    };
    setDevices(prev => [...prev, newRow]);
  };

  const handleSubmit = async () => {
    setMessage('');
    setError('');
    setHasAttemptedSubmit(true);
    setIsSubmitting(true);

    try {
      if (deviceEntryMode === 'details' && devices.length === 0) {
        throw new Error('Please generate and fill in at least one device row.');
      }

      if (userType === 'new') {
        if (!newUser.username?.trim()) throw new Error('User Name is required.');
        const cleanUname = newUser.username.trim().toLowerCase();
        if (users.some(u => (u.username || '').trim().toLowerCase() === cleanUname)) {
          setUsernameTouched(true);
          throw new Error('User Name already exists. Please choose a different User Name.');
        }
        if (!newUser.email?.trim()) throw new Error('Email is required.');
        const cleanEmail = newUser.email.trim().toLowerCase();
        if (users.some(u => (u.email || '').trim().toLowerCase() === cleanEmail)) {
          setEmailTouched(true);
          throw new Error('Email already exists. Please choose a different Email.');
        } 
        if (!newUser.password) {
          setPasswordTouched(true);
          throw new Error('Password is required.');
        }
        if (newUser.password.length < 6) {
          setPasswordTouched(true);
          throw new Error('Please, Enter minimum 6 characters or more for password.');
        }
      }

      if (deviceEntryMode === 'details') {
        const invalidRows = devices.filter(d => !d.deviceId || !/^\d{15}$/.test(String(d.deviceId).trim()));
        if (invalidRows.length > 0) {
          throw new Error('Device IMEI must be exactly 15 numeric digits compulsory. Less than or more than 15 digits cannot be accepted.');
        }

        // Validate Vehicle ID is entered for all rows
        for (let i = 0; i < devices.length; i++) {
          const vid = String(devices[i].vehicleId || '').trim();
          if (!vid) {
            throw new Error(devices.length === 1 ? 'Vehicle ID is required.' : `Row ${i + 1}: Vehicle ID is required.`);
          }
        }

        // Validate unique Vehicle IDs across rows
        const seenVids = new Set();
        for (let i = 0; i < devices.length; i++) {
          const vid = String(devices[i].vehicleId || '').trim().toUpperCase();
          if (seenVids.has(vid)) {
            throw new Error(`Row ${i + 1}: Duplicate Vehicle ID "${devices[i].vehicleId}". Each vehicle must have a unique Vehicle ID.`);
          }
          seenVids.add(vid);
        }


        for (let i = 0; i < devices.length; i++) {
          const did = String(devices[i].deviceId || '').trim();
          if (imeiStatus[i] === 'exists') {
            throw new Error(`IMEI "${did}" already exists in the system. Please use a unique IMEI.`);
          }
          if (imeiStatus[i] === 'checking') {
            throw new Error(`Please wait, still verifying IMEI "${did}".`);
          }
        }
      }

      const payload = {
        userType,
        newUser: userType === 'new' ? newUser : undefined,
        existingUser: userType === 'existing' ? existingUserSelection : undefined,
        devices: devices.map(({ id, ...rest }) => rest)
      };

      const res = await adminApi.onboardDevices(payload);
      if (res.success) {
        setMessage(res.message);
        setTimeout(() => {
          navigate('/admin/devices');
        }, 2000);
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'An error occurred');
    } finally {
      setIsSubmitting(false);
    }
  };

  const inputStyle = {
    width: '100%',
    height: '38px',
    padding: '7px 12px',
    borderRadius: '7px',
    border: '1px solid #CBD5E1',
    fontSize: '13px',
    outline: 'none',
    color: '#0F172A',
    background: '#FFFFFF',
    boxSizing: 'border-box',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.03)'
  };

  return (
    <div style={{ padding: '14px 20px', background: '#EEF5F8', minHeight: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>

      {/* Header and Breadcrumbs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '32px',
            height: '32px',
            borderRadius: '8px',
            border: '1px solid #CBD5E1',
            background: '#FFFFFF',
            cursor: 'pointer',
            color: '#334155',
            boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={e => { e.currentTarget.style.background = '#F8FAFC'; e.currentTarget.style.borderColor = '#94A3B8'; }}
          onMouseLeave={e => { e.currentTarget.style.background = '#FFFFFF'; e.currentTarget.style.borderColor = '#CBD5E1'; }}
          title="Go Back"
        >
          <ArrowLeft size={16} />
        </button>
        <h1 style={{ fontSize: '18px', fontWeight: 800, color: '#111827', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
          <Cpu size={20} color="#0F172A" />
          Add Device
        </h1>
      </div>

      {message && (
        <div style={{ padding: '10px 14px', background: '#D1FAE5', border: '1px solid #A7F3D0', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '10px', color: '#059669', marginBottom: '12px' }}>
          <CheckCircle size={18} />
          <div style={{ fontSize: '13px', fontWeight: 600 }}>{message}</div>
        </div>
      )}

      {error && (
        <div style={{ padding: '10px 14px', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '10px', color: '#B91C1C', marginBottom: '12px' }}>
          <AlertCircle size={18} />
          <div style={{ fontSize: '13px', fontWeight: 600 }}>{error}</div>
        </div>
      )}

      {/* Minimalist Bulk Onboarding Callout */}
      <div className="bg-white rounded-xl border border-slate-200/90 px-4 py-2.5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-100 flex items-center justify-center shrink-0">
            <FileSpreadsheet size={16} className="text-orange-500" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-800">Bulk Onboarding</span>
            <span className="text-[11px] font-semibold text-orange-600 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded">
              Fast Import
            </span>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 shrink-0">
          <button
            onClick={() => generateVehicleOnboardingTemplate(groups, user?.orgName)}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
          >
            <Download size={14} className="text-slate-500" />
            <span>Excel Template</span>
          </button>
          <button
            onClick={() => setIsExcelModalOpen(true)}
            className="px-3.5 py-1.5 bg-slate-900 hover:bg-black text-white rounded-lg font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
          >
            <FileSpreadsheet size={14} className="text-amber-400" />
            <span>Upload Excel</span>
          </button>
        </div>
      </div>

      <div style={{ background: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0', padding: '16px 20px', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>

        {step === 1 && (
          <div>
            {/* Quota Banner - only for dealers */}
            {isDealer && (
              <div style={{ background: '#EEF5F8', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px 18px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                  <Shield size={16} color="#0F172A" />
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#475569' }}>
                    Device Allowance — {LICENCE_TYPE_OPTIONS.find(o => o.value === licenceType)?.label || licenceType}
                  </span>
                  {quotaLoading && <Loader2 size={13} color="#94A3B8" className="animate-spin" />}
                </div>
                {quota ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                    {[
                      { label: 'Total Allowed', value: quota.limits?.[licenceType] ?? 0, color: '#475569', bg: '#F1F5F9' },
                      { label: 'Already Used', value: quota.used?.[licenceType] ?? 0, color: '#DC2626', bg: '#FEF2F2' },
                      { label: 'Available', value: quota.available?.[licenceType] ?? 0, color: '#059669', bg: '#D1FAE5' },
                    ].map(({ label, value, color, bg }) => (
                      <div key={label} style={{ background: bg, borderRadius: '8px', padding: '8px 12px', textAlign: 'center' }}>
                        <div style={{ fontSize: '20px', fontWeight: 800, color }}>{value}</div>
                        <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B', marginTop: '2px' }}>{label}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '13px', color: '#94A3B8' }}>Loading quota information...</div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '32px 16px' }}>
              <div style={{ width: '100%', maxWidth: '340px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                    Licence Type <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <SearchableSelect
                    options={LICENCE_TYPE_OPTIONS}
                    value={licenceType}
                    onChange={(val) => setLicenceType(val || 'Starter')}
                    placeholder="-- Select Licence Type --"
                    searchPlaceholder="Search licence type..."
                    triggerStyle={{
                      height: '46px',
                      padding: '10px 14px',
                      fontSize: '15px',
                      borderColor: '#CBD5E1',
                      borderRadius: '8px',
                      background: '#FFFFFF'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                    Quantity <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Enter Quantity"
                    style={{ ...inputStyle, height: '40px', borderRadius: '8px' }}
                    value={numDevices}
                    onChange={e => setNumDevices(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleStep1Submit(); }}
                  />
                </div>

                <div style={{ marginTop: '6px' }}>
                  <button
                    type="button"
                    onClick={handleStep1Submit}
                    style={{
                      width: '100%',
                      height: '42px',
                      padding: '0 24px',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 700,
                      color: '#FFFFFF',
                      background: '#0F172A',
                      border: 'none',
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(249,115,22,0.25)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      whiteSpace: 'nowrap',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    Next Step
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            {/* Business Information Section Header with Segmented Pill Toggle */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-4 bg-orange-500 rounded-full inline-block" />
                <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#111827', margin: 0 }}>Business Information</h2>
              </div>

              {/* Segmented Pill Toggle */}
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setUserType('new')}
                  className={`px-4 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    userType === 'new'
                      ? 'bg-white text-orange-600 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  New User
                </button>
                <button
                  type="button"
                  onClick={() => setUserType('existing')}
                  className={`px-4 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    userType === 'existing'
                      ? 'bg-white text-orange-600 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Existing User
                </button>
              </div>
            </div>

            {/* User Details Form */}
            {userType === 'new' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5 mb-5">
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    User Name <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      placeholder="Enter User Name"
                      style={{
                        ...inputStyle,
                        paddingRight: isUsernameExists ? '32px' : '10px',
                        borderColor: isUsernameExists ? '#EF4444' : '#CBD5E1',
                        boxShadow: isUsernameExists ? '0 0 0 1px rgba(239, 68, 68, 0.2)' : '0 1px 2px rgba(0, 0, 0, 0.03)'
                      }}
                      autoComplete="new-password"
                      value={newUser.username}
                      onChange={e => {
                        setNewUser({ ...newUser, username: e.target.value, name: e.target.value });
                      }}
                      onBlur={() => setUsernameTouched(true)}
                    />
                    {isUsernameExists && (
                      <div style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center' }}>
                        <AlertCircle size={15} color="#EF4444" />
                      </div>
                    )}
                  </div>
                  {isUsernameExists && (
                    <div style={{ fontSize: '11px', color: '#EF4444', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <AlertCircle size={12} /> Username already exists
                    </div>
                  )}
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Email <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="email"
                      placeholder="Enter Email"
                      style={{
                        ...inputStyle,
                        paddingRight: isEmailExists ? '32px' : '10px',
                        borderColor: isEmailExists ? '#EF4444' : '#CBD5E1',
                        boxShadow: isEmailExists ? '0 0 0 1px rgba(239, 68, 68, 0.2)' : '0 1px 2px rgba(0, 0, 0, 0.03)'
                      }}
                      value={newUser.email}
                      onChange={e => {
                        setNewUser({ ...newUser, email: e.target.value });
                      }}
                      onBlur={() => setEmailTouched(true)}
                    />
                    {isEmailExists && (
                      <div style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center' }}>
                        <AlertCircle size={15} color="#EF4444" />
                      </div>
                    )}
                  </div>
                  {isEmailExists && (
                    <div style={{ fontSize: '11px', color: '#EF4444', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <AlertCircle size={12} /> Email already exists
                    </div>
                  )}
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Mobile Number <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Enter Mobile Number"
                    style={inputStyle}
                    value={newUser.phone}
                    onChange={e => setNewUser({ ...newUser, phone: e.target.value })}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Password <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Enter Password"
                      style={{
                        ...inputStyle,
                        paddingRight: '32px',
                        borderColor: isPasswordError ? '#EF4444' : '#CBD5E1',
                        boxShadow: isPasswordError ? '0 0 0 1px rgba(239, 68, 68, 0.2)' : '0 1px 2px rgba(0, 0, 0, 0.03)'
                      }}
                      autoComplete="new-password"
                      value={newUser.password}
                      onChange={e => {
                        setPasswordTouched(true);
                        setNewUser({ ...newUser, password: e.target.value });
                      }}
                      onBlur={() => setPasswordTouched(true)}
                    />
                    <div style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center' }}>
                      {isPasswordError ? (
                        <AlertCircle size={15} color="#EF4444" />
                      ) : newUser.password ? (
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', color: '#94A3B8', display: 'flex', alignItems: 'center' }}
                        >
                          {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {isPasswordError && (
                    <div style={{ color: '#EF4444', fontSize: '11px', marginTop: '3px', fontWeight: 500 }}>
                      Please, Enter minimum 6 characters or more
                    </div>
                  )}
                </div>
                {!isDealer && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                      Add to Existing Group <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 400 }}>(Optional)</span>
                    </label>
                    <SearchableSelect
                      options={apiIntegrationGroups.map(g => ({
                        value: g.id,
                        label: g.name
                      }))}
                      value={newUser.existingGroupId || ''}
                      onChange={val => setNewUser(prev => ({ ...prev, existingGroupId: val }))}
                      placeholder="-- Select Group (Optional) --"
                      searchPlaceholder="Search group..."
                      emptyMessage="No groups found"
                      triggerStyle={{ height: '38px', borderRadius: '7px', borderColor: '#CBD5E1', fontSize: '13px' }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Select User <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <SearchableSelect
                    options={users
                      .filter(u => u.role !== 'superadmin')
                      .map(u => ({
                        value: u.id,
                        label: u.name || u.email,
                        sublabel: u.name && u.email ? u.email : undefined
                      }))}
                    value={existingUserSelection.userId}
                    onChange={handleExistingUserChange}
                    placeholder="-- Choose User --"
                    searchPlaceholder="Search user..."
                    emptyMessage="No users found"
                    triggerStyle={{ height: '38px', borderRadius: '7px', borderColor: '#CBD5E1', fontSize: '13px' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Select Group <span style={{ color: '#EF4444' }}>*</span>
                  </label>
                  <SearchableSelect
                    options={groups.map(g => ({
                      value: g.id,
                      label: g.name
                    }))}
                    value={existingUserSelection.groupId}
                    onChange={val => setExistingUserSelection(prev => ({ ...prev, groupId: val }))}
                    placeholder="-- Choose Group --"
                    searchPlaceholder="Search group..."
                    emptyMessage="No groups found"
                    triggerStyle={{ height: '38px', borderRadius: '7px', borderColor: '#CBD5E1', fontSize: '13px' }}
                  />
                </div>
                {!isDealer && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                      Add to Existing Group <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 400 }}>(Optional)</span>
                    </label>
                    <SearchableSelect
                      options={apiIntegrationGroups
                        .filter(g => String(g.id) !== String(existingUserSelection.groupId))
                        .map(g => ({
                          value: g.id,
                          label: g.name
                        }))}
                      value={existingUserSelection.additionalGroupId || ''}
                      onChange={val => setExistingUserSelection(prev => ({ ...prev, additionalGroupId: val }))}
                      placeholder="-- Select Group (Optional) --"
                      searchPlaceholder="Search group..."
                      emptyMessage="No groups found"
                      triggerStyle={{ height: '38px', borderRadius: '7px', borderColor: '#CBD5E1', fontSize: '13px' }}
                    />
                  </div>
                )}
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Select Organization
                  </label>
                  <SearchableSelect
                    options={orgs.map(o => ({
                      value: o.id,
                      label: o.name
                    }))}
                    value={existingUserSelection.orgId}
                    onChange={val => setExistingUserSelection(prev => ({ ...prev, orgId: val }))}
                    placeholder="-- Choose Organization --"
                    searchPlaceholder="Search organization..."
                    emptyMessage="No organizations found"
                    triggerStyle={{ height: '38px', borderRadius: '7px', borderColor: '#CBD5E1', fontSize: '13px' }}
                  />
                </div>
              </div>
            )}

            {/* Device Configuration Header */}
            <div className="flex items-center gap-2 mb-3 mt-4 pt-4 border-t border-slate-100">
              <span className="w-1.5 h-4 bg-orange-500 rounded-full inline-block" />
              <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#111827', margin: 0 }}>Device Configuration</h2>
              <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 500, marginLeft: '4px' }}>
                ({devices.length} {devices.length === 1 ? 'device' : 'devices'})
              </span>
            </div>

            {/* Device Table */}
            {devices.length > 0 && (
              <div style={{ overflowX: 'auto', border: '1px solid #CBD5E1', borderRadius: '8px', marginBottom: '20px', background: '#FFFFFF', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#F8FAFC', color: '#334155', borderBottom: '1px solid #CBD5E1' }}>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '34px', textAlign: 'center', borderRight: '1px solid #E2E8F0' }}>No</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '130px', borderRight: '1px solid #E2E8F0' }}>LicenceId</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '155px', borderRight: '1px solid #E2E8F0' }}>
                        Device ID(IMEI) <span style={{ color: '#EF4444' }}>*</span>
                      </th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '125px', borderRight: '1px solid #E2E8F0' }}>
                        Vehicle Id <span style={{ color: '#EF4444' }}>*</span>
                      </th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '120px', borderRight: '1px solid #E2E8F0' }}>GPS SIM 1</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '120px', borderRight: '1px solid #E2E8F0' }}>GPS SIM 2</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '230px', borderRight: '1px solid #E2E8F0' }}>Device Type</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, width: '135px', borderRight: '1px solid #E2E8F0' }}>Vehicle Type</th>
                      <th style={{ padding: '7px 8px', fontSize: '11.5px', fontWeight: 700, textAlign: 'center', width: '120px' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((device, idx) => (
                      <React.Fragment key={device.id}>
                        <tr style={{ borderBottom: '1px solid #E2E8F0', background: '#FFFFFF' }}>
                          <td style={{ padding: '6px 6px', fontSize: '11.5px', fontWeight: 600, color: '#64748B', textAlign: 'center', borderRight: '1px solid #E2E8F0', width: '34px' }}>{idx + 1}</td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '130px' }}>
                            <div style={{ padding: '4px 6px', background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '5px', fontSize: '11px', color: '#334155', fontFamily: 'monospace', fontWeight: 600, letterSpacing: '0.01em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {device.licenceId}
                            </div>
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '155px' }}>
                            <input
                              type="text"
                              placeholder="15-digit IMEI"
                              maxLength={15}
                              value={device.deviceId}
                              onChange={(e) => updateDevice(idx, 'deviceId', e.target.value)}
                              onPaste={(e) => {
                                e.preventDefault();
                                const pasted = (e.clipboardData || window.clipboardData)?.getData('text') || '';
                                const clean = String(pasted).replace(/\D/g, '').slice(0, 15);
                                updateDevice(idx, 'deviceId', clean);
                              }}
                              style={{
                                ...inputStyle,
                                height: '32px',
                                padding: '3px 8px',
                                fontSize: '11.5px',
                                border: imeiStatus[idx] === 'exists'
                                  ? '2px solid #EF4444'
                                  : imeiStatus[idx] === 'ok'
                                    ? '1.5px solid #10B981'
                                    : device.deviceId && device.deviceId.length !== 15
                                      ? '1.5px solid #EF4444'
                                      : '1px solid #CBD5E1',
                                background: imeiStatus[idx] === 'exists'
                                  ? '#FEF2F2'
                                  : imeiStatus[idx] === 'ok'
                                    ? '#F0FDF4'
                                    : '#FFFFFF'
                              }}
                            />
                            {device.deviceId && device.deviceId.length !== 15 && (
                              <div style={{ fontSize: '9.5px', color: '#EF4444', fontWeight: 700, marginTop: '2px' }}>
                                {device.deviceId.length}/15 digits
                              </div>
                            )}
                            {device.deviceId && device.deviceId.length === 15 && imeiStatus[idx] === 'checking' && (
                              <div style={{ fontSize: '10px', color: '#64748B', fontWeight: 600, marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
                                Checking IMEI...
                              </div>
                            )}
                            {device.deviceId && device.deviceId.length === 15 && imeiStatus[idx] === 'exists' && (
                              <div style={{ fontSize: '10px', color: '#DC2626', fontWeight: 800, marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <AlertTriangle size={12} color="#DC2626" />
                                <span>{imeiErrorMsg[idx] || 'IMEI already exists in the system'}</span>
                              </div>
                            )}
                            {device.deviceId && device.deviceId.length === 15 && imeiStatus[idx] === 'ok' && (
                              <div style={{ fontSize: '10px', color: '#16A34A', fontWeight: 700, marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CheckCircle size={12} color="#16A34A" />
                                <span>IMEI available</span>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '125px' }}>
                            <input
                              type="text"
                              placeholder="Vehicle Id *"
                              value={device.vehicleId}
                              onChange={(e) => updateDevice(idx, 'vehicleId', e.target.value)}
                              style={{
                                ...inputStyle,
                                height: '32px',
                                padding: '3px 8px',
                                fontSize: '11.5px',
                                border: hasAttemptedSubmit && !device.vehicleId?.trim() ? '1.5px solid #EF4444' : '1px solid #CBD5E1',
                                background: hasAttemptedSubmit && !device.vehicleId?.trim() ? '#FEF2F2' : '#FFFFFF'
                              }}
                            />
                            {hasAttemptedSubmit && !device.vehicleId?.trim() && (
                              <div style={{ fontSize: '9.5px', color: '#EF4444', fontWeight: 700, marginTop: '2px' }}>
                                Vehicle ID required
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '120px' }}>
                            <input
                              type="text" placeholder="GPS SIM 1" value={device.gpsSimNo}
                              onChange={(e) => updateDevice(idx, 'gpsSimNo', e.target.value)}
                              style={{ ...inputStyle, height: '32px', padding: '3px 8px', fontSize: '11.5px' }}
                            />
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '125px' }}>
                            <input
                              type="text" placeholder="GPS SIM 2" value={device.gpsSimNo2 || ''}
                              onChange={(e) => updateDevice(idx, 'gpsSimNo2', e.target.value)}
                              style={{ ...inputStyle, height: '32px', padding: '3px 8px', fontSize: '11.5px' }}
                            />
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '230px' }}>
                            <SearchableSelect
                              options={DEVICE_TYPE_OPTIONS}
                              value={device.deviceType || ''}
                              onChange={(val) => updateDevice(idx, 'deviceType', val)}
                              placeholder="-- Device Type --"
                              searchPlaceholder="Search device type..."
                              emptyMessage="No device type found"
                              usePortal={true}
                              triggerStyle={{
                                height: '32px',
                                padding: '3px 8px',
                                fontSize: '11.5px',
                                borderColor: '#CBD5E1',
                                borderRadius: '5px',
                                background: '#FFFFFF'
                              }}
                            />
                          </td>
                          <td style={{ padding: '6px 6px', borderRight: '1px solid #E2E8F0', width: '135px' }}>
                            <SearchableSelect
                              options={VEHICLE_TYPE_OPTIONS}
                              value={device.vehicleTypeSelect}
                              onChange={(val) => updateDevice(idx, 'vehicleTypeSelect', val)}
                              placeholder="-- Vehicle Type --"
                              searchPlaceholder="Search type..."
                              emptyMessage="No type found"
                              usePortal={true}
                              triggerStyle={{
                                height: '32px',
                                padding: '3px 8px',
                                fontSize: '11.5px',
                                borderColor: '#CBD5E1',
                                borderRadius: '5px',
                                background: '#FFFFFF'
                              }}
                            />
                          </td>
                          <td style={{ padding: '6px 6px', textAlign: 'center', width: '120px' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                              <button
                                type="button"
                                onClick={() => toggleRowExpansion(idx)}
                                style={{
                                  padding: '5px 8px',
                                  background: expandedRows[idx] ? '#F1F5F9' : '#0F172A',
                                  color: expandedRows[idx] ? '#334155' : '#FFFFFF',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  border: expandedRows[idx] ? '1px solid #CBD5E1' : 'none',
                                  borderRadius: '5px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  boxShadow: expandedRows[idx] ? 'none' : '0 1px 3px rgba(249,115,22,0.2)'
                                }}
                                title={expandedRows[idx] ? 'Hide extra fields' : 'Show extra details'}
                              >
                                {expandedRows[idx] ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                <span>{expandedRows[idx] ? 'Hide' : 'Details'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRemoveRow(idx)}
                                style={{
                                  width: '26px',
                                  height: '26px',
                                  padding: 0,
                                  background: '#FEE2E2',
                                  color: '#DC2626',
                                  border: '1px solid #FCA5A5',
                                  borderRadius: '5px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  transition: 'all 0.15s ease'
                                }}
                                title="Remove this device row"
                                onMouseEnter={e => { e.currentTarget.style.background = '#DC2626'; e.currentTarget.style.color = '#FFFFFF'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = '#FEE2E2'; e.currentTarget.style.color = '#DC2626'; }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {expandedRows[idx] && (
                          <tr style={{ background: '#FAFAFA', borderBottom: '1px solid #E2E8F0' }}>
                            <td style={{ borderRight: '1px solid #F1F5F9' }}></td>
                            <td colSpan="8" style={{ padding: '12px 14px' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                {/* Row 1: 4 fields (Full 4-column row) */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                  <div>
                                    <label style={{ fontSize: '11px', fontWeight: 600, color: '#111827', marginBottom: '3px', display: 'block' }}>Vehicle Name</label>
                                    <input
                                      type="text" placeholder="Vehicle Name" value={device.vehicleName}
                                      onChange={(e) => updateDevice(idx, 'vehicleName', e.target.value)}
                                      style={{ ...inputStyle, padding: '5px 8px', fontSize: '12px' }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '11px', fontWeight: 600, color: '#111827', marginBottom: '3px', display: 'block' }}>Odo Distance</label>
                                    <input
                                      type="text" placeholder="Odo Distance" value={device.odoDistance}
                                      onChange={(e) => updateDevice(idx, 'odoDistance', e.target.value)}
                                      style={{ ...inputStyle, padding: '5px 8px', fontSize: '12px' }}
                                    />
                                  </div>
                                  <div>
                                    <ComboboxInput
                                      label="Service Engineer"
                                      value={device.serviceEngineer || ''}
                                      onChange={(val) => updateDevice(idx, 'serviceEngineer', val)}
                                      options={users.map(u => ({
                                        value: u.name || u.email,
                                        label: u.name || u.email,
                                        sublabel: u.name && u.email ? u.email : undefined
                                      }))}
                                      placeholder="-- Select or type Engineer --"
                                      inputStyle={{
                                        padding: '5px 8px',
                                        fontSize: '12px',
                                        height: '32px',
                                        borderColor: '#CBD5E1',
                                        background: '#FFFFFF'
                                      }}
                                    />
                                  </div>
                                  <div>
                                    <ComboboxInput
                                      label="Salesman"
                                      value={device.salesman || ''}
                                      onChange={(val) => updateDevice(idx, 'salesman', val)}
                                      options={users.map(u => ({
                                        value: u.name || u.email,
                                        label: u.name || u.email,
                                        sublabel: u.name && u.email ? u.email : undefined
                                      }))}
                                      placeholder="-- Select or type Salesman --"
                                      inputStyle={{
                                        padding: '5px 8px',
                                        fontSize: '12px',
                                        height: '32px',
                                        borderColor: '#CBD5E1',
                                        background: '#FFFFFF'
                                      }}
                                    />
                                  </div>
                                </div>

                                {/* Row 2: 3 fields (Full 3-column row) */}
                                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-3 gap-3">
                                  <div>
                                    <label style={{ fontSize: '11px', fontWeight: 600, color: '#111827', marginBottom: '3px', display: 'block' }}>Support Person</label>
                                    <input
                                      type="text" placeholder="Support Person" value={device.supportPerson || ''}
                                      onChange={(e) => updateDevice(idx, 'supportPerson', e.target.value)}
                                      style={{ ...inputStyle, padding: '5px 8px', fontSize: '12px' }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '11px', fontWeight: 600, color: '#111827', marginBottom: '3px', display: 'block' }}>Ticket Id</label>
                                    <input
                                      type="text" placeholder="Ticket Id" value={device.ticketId}
                                      onChange={(e) => updateDevice(idx, 'ticketId', e.target.value)}
                                      style={{ ...inputStyle, padding: '5px 8px', fontSize: '12px' }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '11px', fontWeight: 600, color: '#111827', marginBottom: '3px', display: 'block' }}>
                                      Sensor No {!(licenceType === 'Advanced' || licenceType === 'Premium') && <span style={{ color: '#94A3B8', fontWeight: 500 }}>(Adv/Prem only)</span>}
                                    </label>
                                    <input
                                      type="text"
                                      disabled={!(licenceType === 'Advanced' || licenceType === 'Premium')}
                                      placeholder={licenceType === 'Advanced' || licenceType === 'Premium' ? 'Sensor No' : 'N/A for Standard / Standard Pro'}
                                      value={licenceType === 'Advanced' || licenceType === 'Premium' ? device.sensorNo : ''}
                                      onChange={(e) => updateDevice(idx, 'sensorNo', e.target.value)}
                                      style={{
                                        ...inputStyle,
                                        padding: '5px 8px',
                                        fontSize: '12px',
                                        background: licenceType === 'Advanced' || licenceType === 'Premium' ? '#FFFFFF' : '#F1F5F9',
                                        cursor: licenceType === 'Advanced' || licenceType === 'Premium' ? 'text' : 'not-allowed',
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Table actions bar: Add Device button & summary */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', marginTop: '-8px' }}>
              <button
                type="button"
                onClick={handleAddRow}
                style={{
                  padding: '7px 14px',
                  background: '#FFFFFF',
                  border: '1px dashed #334155',
                  borderRadius: '6px',
                  color: '#0F172A',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                  transition: 'all 0.15s ease'
                }}
                onMouseEnter={e => { e.currentTarget.style.background = '#F1F5F9'; }}
                onMouseLeave={e => { e.currentTarget.style.background = '#FFFFFF'; }}
              >
                <Plus size={14} />
                <span>Add Another Device</span>
              </button>

              <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                Total: <strong style={{ color: '#0F172A' }}>{devices.length}</strong> {devices.length === 1 ? 'device' : 'devices'}
              </span>
            </div>

            {/* Final Submit Button */}
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: '8px' }}>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={isSubmitting}
                style={{
                  padding: '9px 36px',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  background: '#f97316',
                  border: 'none',
                  cursor: isSubmitting ? 'not-allowed' : 'pointer',
                  opacity: isSubmitting ? 0.7 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 3px 10px rgba(249,115,22,0.3)',
                  transition: 'all 0.15s ease'
                }}
              >
                {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                <span>{devices.length > 1 ? 'Submit Devices' : 'Submit'}</span>
              </button>
            </div>
          </div>
        )}

      </div>

      {/* Excel Upload Modal */}
      <ExcelBulkUploadModal
        isOpen={isExcelModalOpen}
        onClose={() => setIsExcelModalOpen(false)}
        onSuccess={() => {
          setIsExcelModalOpen(false);
          navigate('/admin/devices');
        }}
        availableGroups={groups}
        availableOrgs={orgs}
        currentOrgId={user?.orgId}
        isSuperAdmin={isSuperAdmin}
      />

      {/* Quick Add Org Modal */}
      {isAddOrgOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800">Quick Add Organization</h3>
              <button onClick={() => setIsAddOrgOpen(false)} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Organization Name</label>
                <input type="text" value={newOrgName} onChange={e => setNewOrgName(e.target.value)} placeholder="e.g. Apex Logistics" className="w-full px-3 py-2 border rounded-lg text-xs" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Organization Type</label>
                <select value={newOrgType} onChange={e => setNewOrgType(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-xs">
                  <option value="company">Company</option>
                  <option value="dealer">Dealer</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setIsAddOrgOpen(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 rounded-lg">Cancel</button>
              <button
                disabled={orgCreating || !newOrgName.trim()}
                onClick={async () => {
                  setOrgCreating(true);
                  try {
                    const res = await createOrg({ name: newOrgName, type: newOrgType });
                    if (res.success) {
                      alert(`Organization "${newOrgName}" created successfully!`);
                      setIsAddOrgOpen(false);
                      setNewOrgName('');
                      adminApi.getOrgs?.().then(r => setOrgs(r.data || []));
                    }
                  } catch (err) {
                    alert(err.response?.data?.error || 'Failed to create organization');
                  } finally {
                    setOrgCreating(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-orange-600 rounded-lg cursor-pointer"
              >
                {orgCreating ? 'Creating...' : 'Save Organization'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Group Modal */}
      {isAddGroupOpen && (
        <AddGroupModal
          isOpen={isAddGroupOpen}
          onClose={() => setIsAddGroupOpen(false)}
          orgs={orgs}
          onSave={async (groupData) => {
            try {
              await adminApi.createGroup(groupData);
              setIsAddGroupOpen(false);
              const r = await adminApi.getGroups?.();
              setGroups(r?.data || []);
            } catch (err) {
              throw err;
            }
          }}
        />
      )}

      {/* Quick Add User Modal */}
      {isAddUserOpen && (
        <AddUserModal
          isOpen={isAddUserOpen}
          onClose={() => setIsAddUserOpen(false)}
          orgs={orgs}
          onSave={async (userData) => {
            try {
              await adminApi.createUser(userData);
              setIsAddUserOpen(false);
              const r = await adminApi.getUsers?.();
              setUsers(r?.data || []);
            } catch (err) {
              throw err;
            }
          }}
        />
      )}

    </div>
  );
};

export default OnBoardDevicePage;

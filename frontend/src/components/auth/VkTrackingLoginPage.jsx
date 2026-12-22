import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, AlertCircle, Lock, User, Eye, EyeOff, Phone, Mail, ShieldCheck } from 'lucide-react';
import { motion } from 'framer-motion';
import { getFullImageUrl } from '../../utils/branding';

/**
 * Dedicated dealer login screen for VK Tracking GPS (vktrackinggps.in / vktrack.com).
 * Isolated from the default FuelTracks login screen so updates to other dealers do not affect it.
 */
const VkTrackingLoginPage = ({
  dealerBranding,
  identifier,
  setIdentifier,
  password,
  setPassword,
  showPassword,
  setShowPassword,
  loading,
  error,
  handleSubmit,
}) => {
  const brandName = dealerBranding?.brand_name || 'VK TRACKING GPS';
  const tagline = dealerBranding?.brand_tagline || 'Real-Time Vehicle Tracking & Fleet Management System';
  const supportPhone = dealerBranding?.support_phone;
  const supportEmail = dealerBranding?.support_email;
  const footerText = dealerBranding?.footer_text || `© ${new Date().getFullYear()} VK Tracking Solutions. All rights reserved.`;

  return (
    <div className="min-h-screen lg:h-screen flex flex-col justify-between bg-white font-sans text-slate-800 relative overflow-y-auto lg:overflow-hidden">
      {/* Top Curved Navy & Cyan Wave Header matching VK Tracking GPS identity */}
      <div className="w-full pointer-events-none select-none shrink-0">
        <svg
          viewBox="0 0 1440 110"
          preserveAspectRatio="none"
          className="w-full h-14 sm:h-20 block"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M0,0 L1440,0 L1440,54 C1120,108 690,8 340,68 C170,96 65,78 0,58 Z"
            fill="#0095DA"
            opacity="0.9"
          />
          <path
            d="M0,0 L1440,0 L1440,36 C1100,92 670,-4 310,54 C160,78 60,64 0,44 Z"
            fill="#0B2D6B"
          />
        </svg>
      </div>

      {/* Main Content Area */}
      <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 lg:py-0 flex-1 flex items-center z-10">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
          {/* Left Side: VK Tracking GPS Brand Banner Showcase */}
          <motion.div
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="lg:col-span-7 flex flex-col items-center lg:items-start"
          >
            {/* Prominent VK Tracking GPS Logo + Live badge above banner on desktop */}
            <div className="hidden lg:flex items-center justify-between w-full gap-4 mb-3.5">
              <img
                src="/vk-logo.png"
                alt={brandName}
                className="h-14 w-auto max-w-[320px] object-contain"
                onError={(e) => {
                  if (dealerBranding?.logo_url) {
                    e.currentTarget.src = getFullImageUrl(dealerBranding.logo_url);
                  } else {
                    e.currentTarget.style.display = 'none';
                  }
                }}
              />
              <span className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] px-3.5 py-1.5 rounded-full bg-sky-50 border border-sky-200 text-[#0B2D6B] shrink-0">
                <span className="w-2 h-2 rounded-full bg-[#0095DA] animate-pulse" />
                Live GPS Telematics
              </span>
            </div>

            {/* Clean full-visibility VK Tracking GPS poster/banner */}
            <div className="w-full rounded-2xl overflow-hidden bg-white border border-sky-100 shadow-[0_18px_45px_rgba(11,45,107,0.12)]">
              <img
                src="/vktrackinggps-banner.jpg"
                alt="VK Tracking GPS — Vehicle Tracking System"
                className="w-full h-auto object-contain block"
              />
            </div>

            <p className="hidden lg:block mt-3 text-xs sm:text-sm text-slate-600 font-medium">
              {tagline}
            </p>
          </motion.div>

          {/* Right Side: Login Form Card */}
          <div className="w-full lg:col-span-5 max-w-md mx-auto">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
              className="relative p-[2px] rounded-2xl bg-gradient-to-br from-[#0095DA] via-[#0B2D6B] to-[#A61B7A] shadow-[0_20px_50px_rgba(11,45,107,0.16)]"
            >
              <div className="bg-white rounded-[14px] p-6 sm:p-8">
                {/* Brand Header inside Login Card */}
                <div className="flex flex-col items-center text-center mb-6">
                  <img
                    src="/vk-logo.png"
                    alt={brandName}
                    className="h-12 w-auto max-w-[240px] object-contain mb-3 lg:hidden"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                  <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0B2D6B] tracking-tight">
                    Welcome Back!
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1">
                    Sign in to your <span className="font-bold text-[#0095DA]">{brandName}</span> portal
                  </p>
                </div>

                {error && (
                  <div className="flex items-center gap-2 p-3 mb-5 bg-red-50 border border-red-200 rounded-xl text-red-600 text-sm">
                    <AlertCircle size={16} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                      Username / Email
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                        <User size={18} />
                      </div>
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="Enter your username or email"
                        className="w-full pl-10 pr-4 py-2.5 sm:py-3 bg-slate-50/60 border border-slate-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0095DA]/30 focus:border-[#0095DA] transition-all placeholder:text-slate-400 text-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                        <Lock size={18} />
                      </div>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-10 py-2.5 sm:py-3 bg-slate-50/60 border border-slate-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0095DA]/30 focus:border-[#0095DA] transition-all placeholder:text-slate-400 text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-[#0B2D6B]"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-0.5">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        className="w-4 h-4 rounded border-slate-300 text-[#0095DA] focus:ring-[#0095DA] accent-[#0095DA]"
                      />
                      <span className="text-xs sm:text-sm font-medium text-slate-700">Remember Me</span>
                    </label>
                    <Link
                      to="/forgot-password"
                      className="text-xs sm:text-sm font-semibold text-[#0095DA] hover:text-[#0B2D6B] transition-colors"
                    >
                      Forgot Password?
                    </Link>
                  </div>

                  <motion.button
                    type="submit"
                    disabled={loading}
                    whileTap={{ scale: 0.98 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    className="w-full flex items-center justify-center gap-2 py-3 sm:py-3.5 text-white rounded-xl font-bold text-sm transition-all disabled:opacity-70 disabled:cursor-not-allowed hover:shadow-lg cursor-pointer mt-1"
                    style={{
                      background: 'linear-gradient(90deg, #0B2D6B 0%, #0077C8 55%, #0095DA 100%)',
                      boxShadow: '0 6px 18px rgba(0, 149, 218, 0.28)',
                    }}
                  >
                    {loading ? <Loader2 size={18} className="animate-spin" /> : <><ArrowRight size={18} /> LOGIN</>}
                  </motion.button>
                </form>

                {/* Role & Support Info */}
                <div className="mt-5 bg-sky-50/70 border border-sky-100 rounded-xl p-3 flex items-center justify-center gap-2.5">
                  <div className="text-[#0095DA] bg-white p-1.5 rounded-lg shadow-2xs border border-sky-100 shrink-0">
                    <ShieldCheck size={17} />
                  </div>
                  <p className="text-xs text-slate-700 font-medium leading-tight">
                    Secure Vehicle Tracking Portal &bull; Role-based dashboard access
                  </p>
                </div>

                {(supportPhone || supportEmail) && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600">
                    {supportPhone && (
                      <a href={`tel:${supportPhone}`} className="inline-flex items-center gap-1 hover:text-[#0B2D6B]">
                        <Phone size={12} className="text-[#0095DA]" />
                        {supportPhone}
                      </a>
                    )}
                    {supportEmail && (
                      <a href={`mailto:${supportEmail}`} className="inline-flex items-center gap-1 hover:text-[#0B2D6B]">
                        <Mail size={12} className="text-[#0095DA]" />
                        {supportEmail}
                      </a>
                    )}
                  </div>
                )}

                <div className="mt-3.5 text-center">
                  <Link
                    to="/privacy-policy"
                    className="text-xs font-semibold text-slate-500 hover:text-[#0B2D6B] transition-colors"
                  >
                    Privacy Policy
                  </Link>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </div>

      {/* Bottom Blue Accent Bar + Footer matching banner */}
      <div className="w-full shrink-0 mt-4 lg:mt-0">
        <div className="text-center text-[11px] text-slate-500 pb-2 px-4">
          {footerText}
        </div>
        <div className="h-3 w-full bg-gradient-to-r from-[#0B2D6B] via-[#0095DA] to-[#0B2D6B]" />
      </div>
    </div>
  );
};

export default VkTrackingLoginPage;

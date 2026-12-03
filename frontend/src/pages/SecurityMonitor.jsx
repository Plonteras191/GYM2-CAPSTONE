import { useState, useEffect, useCallback } from 'react';
import { FiCamera, FiUserCheck, FiArrowRight, FiUserPlus } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { getMediaUrl } from '../utils/mediaUrl';
import { formatTime12h } from '../utils/dateFormat';
import { poll, useMonitorCamera } from '../hooks/useMonitorCamera';
import { CameraButton, MonitorCamera, MonitorStatus } from '../components/ui/MonitorCamera';
import ManualCheckInModal from '../components/ui/ManualCheckInModal';
import AlertDialog from '../components/ui/AlertDialog';
import Badge from '../components/ui/Badge';
import GalleryHealthBanner from '../components/ui/GalleryHealthBanner';

function AttendanceAvatar({ member }) {
  const [imageFailed, setImageFailed] = useState(false);
  const name = `${member?.first_name || ''} ${member?.last_name || ''}`.trim();
  // The face enrollment photo is private biometric data; only the profile picture is shown.
  const profilePic = member?.profile_pic ? getMediaUrl(member.profile_pic) : null;

  if (profilePic && !imageFailed) {
    return (
      <img
        src={profilePic}
        alt={`${name || 'Member'} profile`}
        onError={() => setImageFailed(true)}
        className="h-9 w-9 flex-shrink-0 rounded-full border border-line object-cover md:h-10 md:w-10"
      />
    );
  }

  return (
    <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-hover font-display text-sm font-semibold text-ink-2 md:h-10 md:w-10">
      {name.charAt(0) || '?'}
    </div>
  );
}

function AttendanceBadges({ log }) {
  const badges = [];
  if (log.reactivated) {
    badges.push(['Returned', 'info', 'Was Inactive; set back to Active by this check-in']);
  }
  if (log.subscription_status === 'paused') {
    badges.push(['Paused', 'default', 'Subscription paused: resume it on the Packages page when the member is back']);
  } else if (log.subscription_status === 'expired') {
    badges.push(['Expired', 'warning', 'Subscription expired: ask the member to renew']);
  } else if (log.subscription_status === 'none') {
    badges.push(['No Sub', 'default', 'No subscription on record']);
  } else if (log.subscription_status === 'active') {
    badges.push(['Active', 'success', 'Subscription active']);
  }
  if (log.source === 'manual') {
    badges.push(['Manual', 'default', 'Checked in by staff']);
  }
  if (badges.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {badges.map(([label, variant, title]) => (
        <span key={label} title={title}><Badge size="sm" variant={variant}>{label}</Badge></span>
      ))}
    </div>
  );
}

export default function SecurityMonitor() {
  const navigate = useNavigate();
  const camera = useMonitorCamera('security_feed');
  const [liveLogs, setLiveLogs] = useState([]);
  const [isManualCheckInOpen, setIsManualCheckInOpen] = useState(false);

  const loadLogs = useCallback(async () => {
    try {
      const res = await api.get('/attendance/today');
      setLiveLogs(res.data);
    } catch (error) {
      console.error("Failed to refresh today's attendance logs:", error);
    }
  }, []);
  useEffect(() => poll(loadLogs, 3000), [loadLogs]);

  return (
    <div className="p-3 sm:p-4 md:p-6 max-w-7xl mx-auto min-h-full h-auto lg:h-full flex flex-col">
      <GalleryHealthBanner />
      <div className="flex flex-col lg:flex-row gap-4 sm:gap-6 flex-1 min-h-0">

        <MonitorCamera camera={camera} alt="Live CCTV">
          <CameraButton label="Manual check-in (when the camera cannot recognize a member)" onClick={() => setIsManualCheckInOpen(true)}>
            <FiUserPlus className="size-4 md:size-5" />
          </CameraButton>
        </MonitorCamera>

        <div className="flex min-h-[380px] w-full flex-shrink-0 flex-col lg:h-full lg:w-1/4">
          <section className="rise flex h-full flex-col overflow-hidden rounded-2xl border border-edge bg-panel" style={{ '--i': 1 }}>

            <header className="flex flex-shrink-0 items-center justify-between border-b border-line bg-field px-4 py-3">
              <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-ink">
                <FiUserCheck className="text-muted" size={16} />
                Current Attendance
              </h3>
              <span className="rounded-full bg-hover px-2.5 py-0.5 font-display text-sm font-semibold tabular-nums text-ink-2" title="Check-ins today">
                {liveLogs.length}
              </span>
            </header>

            <div className="hidden-scrollbar flex-1 space-y-0.5 overflow-y-auto p-2.5">
               {liveLogs.length === 0 ? (
                   <div className="mt-8 flex flex-col items-center gap-3 px-4 text-center">
                     <span className="flex h-11 w-11 items-center justify-center rounded-full bg-hover text-muted"><FiCamera size={20} /></span>
                     <p className="text-sm font-semibold text-ink">
                       {camera.engineOnline === false ? 'Engine offline' : 'No check-ins yet today'}
                     </p>
                     <p className="text-xs text-muted">
                       {camera.engineOnline === false
                         ? 'Start the Python engine to record attendance.'
                         : 'Members appear here when the camera recognizes them.'}
                     </p>
                   </div>
               ) : (
                   liveLogs.map((log, index) => {
                    const memberName = log.member
                      ? `${log.member.first_name} ${log.member.last_name}`
                      : (log.member_name_snapshot || 'Deleted member');
                     return (
                     <div key={log.id} className="animate-in fade-in slide-in-from-right-4 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-hover" style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
                        <AttendanceAvatar member={log.member} />
                        <div className="min-w-0 flex-1">
                         <button type="button" onClick={() => log.member?.id && navigate('/members', { state: { memberId: log.member.id } })} className={`block max-w-full truncate text-left text-sm font-semibold leading-tight text-ink${log.member?.id ? ' link-draw' : ''}`}>{memberName}</button>
                         <p className="mt-0.5 truncate text-xs text-muted tabular-nums">
                           {formatTime12h(log.time_in)}
                         </p>
                         <AttendanceBadges log={log} />
                       </div>
                    </div>
                   )})
               )}
            </div>

            <MonitorStatus camera={camera}>
              <button onClick={() => navigate('/reports', { state: { defaultTab: 'Attendance' } })} className="group press mt-2 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold text-ink-2 hover:bg-hover hover:text-ink">
                Full Log <FiArrowRight size={15} className="transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>
            </MonitorStatus>

          </section>
        </div>

      </div>

      <ManualCheckInModal
        isOpen={isManualCheckInOpen}
        onClose={() => setIsManualCheckInOpen(false)}
        onDone={(title, message, type) => {
          camera.showAlert(title, message, type);
          loadLogs();
        }}
      />

      <AlertDialog
        {...camera.alertDialog}
        onClose={camera.closeAlert}
      />

    </div>
  );
}
import React, { useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import MobileCalendarToolbar from '../../../components/ui/MobileCalendarToolbar';
import MobileCalendarDaySheet from '../../../components/ui/MobileCalendarDaySheet';
import CalendarHoverPopover from '../../../components/ui/CalendarHoverPopover';
import { formatTime12h } from '../../../utils/dateFormat';

/**
 * A member's attendance month calendar: each check-in day shows its time-in,
 * hovering a day shows the details, and clicking a day opens them.
 * Used by the member profile and by the Attendance page. Same look and phone
 * toolbar as the Overview calendar (.cal-theme), without Month/List.
 *
 * attendance: the member's check-ins ({ id, date, time_in, ... }).
 */
const ATTENDANCE_COLOR = '#0bb2cf';

export default function MemberAttendanceCalendar({ attendance = [], memberFirstName = 'Member' }) {
  const attendanceCalendarRef = React.useRef(null);
  const calendarBoxRef = React.useRef(null);
  // The calendar sizes itself only when the window resizes. In the profile its
  // box can change width without that (opening, switching tabs), which left
  // the grid narrower than its box: measure again whenever the box changes.
  React.useEffect(() => {
    const box = calendarBoxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => attendanceCalendarRef.current?.getApi().updateSize());
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const [attendanceCalendarTitle, setAttendanceCalendarTitle] = useState('');
  const [selectedAttendanceDate, setSelectedAttendanceDate] = useState(null);
  const [selectedAttendanceEntries, setSelectedAttendanceEntries] = useState([]);
  const [isCurrentMonth, setIsCurrentMonth] = useState(true);

  const handleDatesSet = (dateInfo) => {
    const today = new Date();
    const viewDate = dateInfo.view.currentStart;
    setIsCurrentMonth(viewDate.getMonth() === today.getMonth() && viewDate.getFullYear() === today.getFullYear());
  };

  const attendanceEvents = attendance.map(log => ({
    id: log.id,
    title: `Time In: ${formatTime12h(log.time_in)}`,
    date: log.date,
    backgroundColor: ATTENDANCE_COLOR,
    borderColor: ATTENDANCE_COLOR,
    extendedProps: { logId: log.id, timeIn: formatTime12h(log.time_in) }
  }));

  const [hoveredAttendanceDay, setHoveredAttendanceDay] = useState(null);
  const attendanceHoverTimeoutRef = React.useRef(null);

  const handleAttendanceMouseMove = (e) => {
    if (selectedAttendanceDate) return;
    const dayCell = e.target.closest('.fc-daygrid-day');
    if (!dayCell) {
      if (attendanceHoverTimeoutRef.current) clearTimeout(attendanceHoverTimeoutRef.current);
      attendanceHoverTimeoutRef.current = setTimeout(() => setHoveredAttendanceDay(null), 120);
      return;
    }
    const dateStr = dayCell.getAttribute('data-date');
    if (!dateStr) return;
    if (hoveredAttendanceDay?.date === dateStr) return;

    const entries = attendance.filter(log => log.date === dateStr);
    if (!entries.length) {
      if (attendanceHoverTimeoutRef.current) clearTimeout(attendanceHoverTimeoutRef.current);
      setHoveredAttendanceDay(null);
      return;
    }

    if (attendanceHoverTimeoutRef.current) clearTimeout(attendanceHoverTimeoutRef.current);
    const rect = dayCell.getBoundingClientRect();
    attendanceHoverTimeoutRef.current = setTimeout(() => {
      setHoveredAttendanceDay({
        date: dateStr,
        events: entries.map(log => ({
          id: log.id,
          title: 'Gym Attendance Confirmed',
          color: '#0bb2cf',
          type: 'attendance',
          time: `Time in: ${formatTime12h(log.time_in)}`,
          detail: `${memberFirstName} checked in at ${formatTime12h(log.time_in)}`
        })),
        rect
      });
    }, 80);
  };

  const handleAttendanceMouseLeave = () => {
    if (attendanceHoverTimeoutRef.current) clearTimeout(attendanceHoverTimeoutRef.current);
    attendanceHoverTimeoutRef.current = setTimeout(() => setHoveredAttendanceDay(null), 150);
  };

  const showAttendanceDay = (date) => {
    if (!date) return;
    setHoveredAttendanceDay(null);
    setSelectedAttendanceDate(date);
    const entries = attendance.filter(log => log.date === date);
    if (!entries.length) {
      setSelectedAttendanceEntries([]);
      return;
    }
    setSelectedAttendanceEntries(entries.map(log => ({
      id: log.id,
      title: 'Gym Attendance Confirmed',
      color: '#0bb2cf',
      type: 'attendance',
      time: `Time in: ${formatTime12h(log.time_in)}`,
      detail: `${memberFirstName} checked in at ${formatTime12h(log.time_in)}`
    })));
  };

  const calendarApi = () => attendanceCalendarRef.current?.getApi();

  return (
    <>
    <div
      ref={calendarBoxRef}
      onMouseMove={handleAttendanceMouseMove}
      onMouseLeave={handleAttendanceMouseLeave}
      className="cal-theme mobile-calendar-grid min-w-0"
    >
      <MobileCalendarToolbar
        title={attendanceCalendarTitle}
        onPrevious={() => calendarApi()?.prev()}
        onNext={() => calendarApi()?.next()}
        onToday={() => calendarApi()?.today()}
        isOnToday={isCurrentMonth}
      />
      <FullCalendar
        ref={attendanceCalendarRef}
        plugins={[dayGridPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        buttonText={{ today: 'Today' }}
        events={attendanceEvents}
        displayEventTime={false}
        eventDidMount={info => info.el.style.setProperty('--ev', ATTENDANCE_COLOR)}
        height="auto"
        datesSet={(dateInfo) => {
          setAttendanceCalendarTitle(dateInfo.view.title);
          handleDatesSet(dateInfo);
        }}
        dayHeaderContent={(headerInfo) => window.innerWidth < 640 ? headerInfo.text.charAt(0) : headerInfo.text}
        headerToolbar={{ left: 'prev,next today', center: 'title', right: '' }}
        dateClick={info => showAttendanceDay(info.dateStr)}
        eventClick={info => showAttendanceDay(info.event.startStr.slice(0, 10))}
      />
    </div>
    <MobileCalendarDaySheet
      date={selectedAttendanceDate}
      events={selectedAttendanceEntries}
      onClose={() => setSelectedAttendanceDate(null)}
      emptyMessage="No attendance logs recorded for this day."
    />
    <CalendarHoverPopover
      data={selectedAttendanceDate ? null : hoveredAttendanceDay}
      onClick={(date) => {
        setHoveredAttendanceDay(null);
        showAttendanceDay(date);
      }}
      onMouseEnter={() => {
        if (attendanceHoverTimeoutRef.current) clearTimeout(attendanceHoverTimeoutRef.current);
      }}
      onMouseLeave={handleAttendanceMouseLeave}
    />
    </>
  );
}

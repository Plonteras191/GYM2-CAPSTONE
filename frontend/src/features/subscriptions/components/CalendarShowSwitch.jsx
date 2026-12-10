import SegmentedFilter from '../../../components/ui/SegmentedFilter';

/** Quick choice above "Show on calendar": everything, subscriptions, or classes & events. */
export default function CalendarShowSwitch({
  showSubscriptions,
  setShowSubscriptions,
  showCoachEvents,
  setShowCoachEvents,
  selectedSubscriptionCategories,
  setSelectedSubscriptionCategories,
  selectedCoachCategories,
  setSelectedCoachCategories,
  className = 'w-full',
}) {
  const choose = (choice) => {
    const subscriptionsOn = choice !== 'events';
    const eventsOn = choice !== 'subscriptions';
    setShowSubscriptions(subscriptionsOn);
    setShowCoachEvents(eventsOn);
    // Unticking a group empties its list, so turning it back on ticks all of it again.
    if (subscriptionsOn && selectedSubscriptionCategories?.length === 0) setSelectedSubscriptionCategories(null);
    if (eventsOn && selectedCoachCategories?.length === 0) setSelectedCoachCategories(null);
  };

  return (
    <SegmentedFilter
      compact
      label="Show on the calendar"
      className={`${className} border-line-strong!`}
      value={showSubscriptions && showCoachEvents ? 'both' : showSubscriptions ? 'subscriptions' : showCoachEvents ? 'events' : ''}
      onChange={choose}
      options={[
        { value: 'both', label: <><span className="sm:hidden">All</span><span className="hidden sm:inline">Everything</span></> },
        { value: 'subscriptions', label: 'Subscriptions' },
        { value: 'events', label: <><span className="sm:hidden">Classes</span><span className="hidden sm:inline">Classes &amp; events</span></> },
      ]}
    />
  );
}

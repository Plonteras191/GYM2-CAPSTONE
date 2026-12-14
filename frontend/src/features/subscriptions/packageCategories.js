import { toBrandColor } from '../../utils/brandColor';

/** Walk-in packages are one-time visits: they are sold, not subscribed to. The kind decides, as on the server. */
export const isWalkInPackage = (plan) => plan?.category === 'walk_in';

/** With Coach packages come with a training plan. */
export const isWithCoachPackage = (plan) => plan?.category === 'with_coach';

export const getPackageCategoryLabel = (plan) => {
  if (plan?.category === 'with_coach') return 'With Coach Subscription';
  if (plan?.category === 'walk_in') return 'Walk-In';
  return 'Normal Subscription';
};

export const getPackageColor = (plan) => {
  if (plan?.color) return toBrandColor(plan.color);
  if (plan?.category === 'with_coach') return '#164E63';
  if (plan?.category === 'walk_in') return '#A5F3FC';
  return '#0891B2';
};

export const getPackageCategoryOptions = (plans) => {
  const categories = new Map();
  plans.forEach(plan => {
    const value = plan.name;
    if (!categories.has(value)) {
      categories.set(value, { value, label: plan.name, color: getPackageColor(plan) });
    }
  });
  return [...categories.values()];
};

export const getActivePackageCategoryOptions = (plans, subscriptions, today) => {
  const allPlans = (plans.length > 0
    ? plans
    : subscriptions.map(sub => sub.plan || { name: sub.plan_type, category: 'normal' }))
    .filter(plan => !isWalkInPackage(plan));

  return getPackageCategoryOptions(allPlans).map(category => {
    const categoryPlan = allPlans.find(plan => plan.name === category.value);
    const count = subscriptions.filter(sub => {
      const plan = sub.plan || plans.find(item => item.name === sub.plan_type);
      return sub.status === 'Active'
        && sub.start_date <= today
        && (sub.end_date || sub.start_date) >= today
        && (plan?.name || sub.plan_type) === category.value;
    }).length;
    return { ...category, color: getPackageColor(categoryPlan), count };
  });
};

export const getCoachEventCategoryOptions = (categories, events, today) => (
  categories.map(category => ({
    value: category.name,
    label: category.name,
    color: toBrandColor(category.color),
    count: events.filter(event =>
      (event.category?.name || event.category || 'General') === category.name
      && (event.end_date || event.start_date) >= today
    ).length,
  }))
);

const FILTER_GROUPS = ['Annual', 'Monthly', 'With Coach', 'Other'];

/**
 * The package filter's choices: one for each kind of package in the price list.
 * A kind with no package left still shows while a subscription of it is listed.
 * Walk-in packages are sold, not subscribed to, so they are left out.
 */
export const getPackageFilterGroups = (plans, subscriptions) => {
  const groups = new Set([
    ...plans
      .filter(plan => !isWalkInPackage(plan))
      .map(plan => getSubscriptionFilterGroup({ plan_id: plan.id, plan_type: plan.name }, plans)),
    ...subscriptions.map(sub => getSubscriptionFilterGroup(sub, plans)),
  ]);
  return FILTER_GROUPS.filter(group => groups.has(group));
};

/** The package of a subscription: by id, or by name for older records without one. */
export const getSubscriptionPlan = (subscription, plans) => {
  if (subscription?.plan_id) {
    const plan = plans.find(item => String(item.id) === String(subscription.plan_id));
    if (plan) return plan;
  }
  const name = String(subscription?.plan_type || '').trim().toLowerCase();
  return subscription?.plan || plans.find(item => item.name?.trim().toLowerCase() === name) || null;
};

export const getSubscriptionFilterGroup = (subscription, plans) => {
  const plan = getSubscriptionPlan(subscription, plans);
  const names = `${plan?.name || ''} ${subscription?.plan_type || ''}`.toLowerCase();

  if (plan ? plan.category === 'with_coach' || names.includes('with coach') : names.includes('with coach')) return 'With Coach';

  const duration = Number(plan?.duration_days);
  if (names.includes('annual') || duration >= 330) return 'Annual';
  if (names.includes('monthly') || (duration >= 28 && duration <= 31)) return 'Monthly';

  return 'Other';
};

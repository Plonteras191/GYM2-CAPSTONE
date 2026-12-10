import { useState, useEffect, useMemo, useCallback } from 'react';
import memberService from '../../../services/memberService';
import api from '../../../api';
import { useDataCache } from '../../../context/DataCacheContext';

const defaultForm = {
  id: '', firstName: '', lastName: '', email: '', phone: '', address: '', plan: 'Walk-in', status: 'Active',
  enrolledFaceId: null, profilePicUrl: null, dob: '', height: '', weight: '', bodyType: ''
};

export function useMembers() {
  const { getCache, setCache, invalidateCache, invalidateCachePrefix } = useDataCache();
  const [members, setMembers] = useState(() => getCache('members') || []);
  const [isLoading, setIsLoading] = useState(() => !getCache('members'));
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');

  // Modal & selection states
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState(defaultForm);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  // Dialog feedback states
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, title: '', message: '', onConfirm: null });
  const [alertDialog, setAlertDialog] = useState({ isOpen: false, title: '', message: '', type: 'success' });

  const loadMembers = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    try {
      const data = await memberService.getAll();
      setMembers(data);
      setCache('members', data);
    } catch (error) {
      console.error("Failed to load members", error);
      setAlertDialog({ isOpen: true, title: "Couldn't load members", message: 'Check your connection and refresh.', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [setCache]);

  useEffect(() => {
    // Stale-while-revalidate: if cache hit -> already showing data instantly,
    // just background-refresh. If cache miss -> show spinner and fetch.
    const hasCached = !!getCache('members');
    loadMembers(!hasCached);
  }, [loadMembers, getCache]);

  const filteredMembers = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    // A member ID can be typed as "12" or "#12".
    const idQuery = query.replace(/^#/, '');
    return members.filter(m => {
      const fullName = `${m.firstName || ''} ${m.lastName || ''}`.toLowerCase();
      const matchesSearch = fullName.includes(query) ||
                            (m.email && m.email.toLowerCase().includes(query)) ||
                            (m.phone && m.phone.includes(query)) ||
                            (m.address && m.address.toLowerCase().includes(query)) ||
                            (/^\d+$/.test(idQuery) && String(m.id) === idQuery);
      const matchesStatus = filterStatus === 'All' || m.status === filterStatus;
      return matchesSearch && matchesStatus;
    });
  }, [members, searchTerm, filterStatus]);

  /** A member's name and subscription show on these pages too, so they load again. */
  const refreshOtherPages = () => {
    ['members', 'dashboard', 'subscriptions_data', 'transactions_data'].forEach(invalidateCache);
    invalidateCachePrefix('reports_');
    invalidateCachePrefix('attendance');
  };

  const handleAddMember = () => {
    setFormData(defaultForm);
    setIsEditing(false);
    setIsFormOpen(true);
  };

  const handleEditMember = (member) => {
    setFormData(member);
    setIsEditing(true);
    setIsFormOpen(true);
  };

  const handleViewProfile = (member) => {
    setSelectedProfile(member);
    setIsProfileOpen(true);
  };

  const handleDeleteMember = (id) => {
    const member = members.find(m => m.id === id);
    const name = member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() : '';
    setConfirmDialog({
      isOpen: true,
      title: name ? `Delete ${name}?` : 'Delete this member?',
      message: "This can't be undone.",
      points: [
        { text: 'Profile, face photos and training plan' },
        { text: 'Running subscription stops' },
        { keep: true, text: 'Payments and attendance stay saved' },
      ],
      confirmText: 'Delete',
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false })); // Explicit dialog kill
        setDeletingId(id);
        try {
          await api.delete(`/members/${id}`);
          refreshOtherPages();
          setAlertDialog({ isOpen: true, title: 'Member deleted', message: 'Payments and attendance are still saved.', type: 'success' });
          loadMembers(false);
        } catch (error) {
          console.error('Failed to delete member:', error);
          setAlertDialog({
            isOpen: true,
            title: "Couldn't delete",
            message: error.response?.data?.message || "Couldn't delete the member. Try again.",
            type: 'error'
          });
        } finally {
          setDeletingId(null);
        }
      }
    });
  };

  const showAlert = (title, message, type = 'success') => {
    setAlertDialog({ isOpen: true, title, message, type });
  };

  return {
    members,
    filteredMembers,
    isLoading,
    searchTerm,
    setSearchTerm,
    filterStatus,
    setFilterStatus,
    loadMembers,
    isFormOpen,
    setIsFormOpen,
    isEditing,
    formData,
    isProfileOpen,
    setIsProfileOpen,
    selectedProfile,
    deletingId,
    confirmDialog,
    setConfirmDialog,
    alertDialog,
    setAlertDialog,
    handleAddMember,
    handleEditMember,
    handleViewProfile,
    handleDeleteMember,
    showAlert
  };
}

export default useMembers;
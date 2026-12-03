import api from '../api';
import { getMediaUrl } from '../utils/mediaUrl';

/** The /members list in the shape the Member registration page uses. */
export function toMembers(responseData) {
    const dataArray = Array.isArray(responseData) ? responseData : (responseData?.data || []);
    return dataArray.map(dbMember => ({
      id: dbMember.id,
      firstName: dbMember.first_name,
      lastName: dbMember.last_name,
      email: dbMember.email,
      phone: dbMember.phone,
      address: dbMember.address || '',
      plan: dbMember.plan,
      activeMembership: dbMember.active_membership || null,
      status: dbMember.status,
      enrolledFaceId: dbMember.enrolled_face_id,
      profilePicUrl: getMediaUrl(dbMember.profile_pic),
      dob: dbMember.dob || '',
      height: dbMember.height || '',
      weight: dbMember.weight || '',
      bodyType: dbMember.body_type || '',
      customerSince: new Date(dbMember.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    }));
}

export const memberService = {
  async getAll() {
    const response = await api.get('/members');
    return toMembers(response.data);
  },
};

export default memberService;

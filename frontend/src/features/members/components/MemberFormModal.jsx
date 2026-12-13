import React, { useRef, useState } from 'react';
import { FiX, FiSave, FiLoader, FiUpload, FiUserPlus, FiEdit2, FiAlertCircle } from 'react-icons/fi';
import AvatarEditor from 'react-avatar-editor';
import CameraCapture from './CameraCapture';
import api from '../../../api';
import { aiEngineFetch } from '../../../utils/aiEngine';
import { checkFacePhoto, findLookAlikes } from '../faceQuality';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import { getBmiInfo } from '../../../utils/bmi';
import { getLocalDateString } from '../../../utils/dateFormat';
import Button from '../../../components/ui/Button';
import { fieldClass, labelClass } from '../../../components/ui/field';
import StyledSelect from '../../../components/ui/StyledSelect';
import DatePicker from '../../../components/ui/DatePicker';

// The first view is also used as the profile picture, so keep Front first.
// Side views are slight turns: the face recognizer cannot use full profiles.
// "Chin down" matches how ceiling-mounted CCTV sees members.
const FACE_CAPTURE_VIEWS = [
  { label: 'Front', instruction: 'Face the camera and look straight ahead.' },
  { label: 'Chin down', instruction: 'Keep facing the camera and tilt your chin down slightly.' },
  { label: 'Left', instruction: 'Turn your head slightly to your left (about 30°), both eyes visible.' },
  { label: 'Right', instruction: 'Turn your head slightly to your right (about 30°), both eyes visible.' },
];
// Webcams take about a second to adjust to the light after opening; photos
// taken sooner come out dark (the cause of the old unusable enrollments).
const CAMERA_SETTLE_MS = 1200;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The real reason the camera did not open, so the fix is clear. */
const cameraErrorMessage = (error) => {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is blocked for this site. Click the camera icon at the right of the address bar, choose "Always allow", then try again. If Windows blocks it too: Settings › Privacy & security › Camera › allow desktop apps.';
    case 'NotReadableError':
    case 'AbortError':
    case 'TrackStartError':
      return 'Another program is using the camera (for example the Gesture Engine, Zoom, Messenger or the Camera app). Close it, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Check that the camera is plugged in, then try again.';
    default:
      return `The camera could not be opened${error?.name ? ` (${error.name})` : ''}. Try again, or restart the browser.`;
  }
};

/** The date this many years before today, for the date of birth limits. */
const yearsAgo = (years) => {
  const now = new Date();
  return getLocalDateString(new Date(now.getFullYear() - years, now.getMonth(), now.getDate()));
};

const defaultForm = {
  id: '', firstName: '', lastName: '', email: '', phone: '', address: '', plan: 'Walk-in', status: 'Active',
  enrolledFaceId: null, profilePicUrl: null, dob: '', height: '', weight: '', bodyType: ''
};

/* ── Presentation helpers ── */
const Required = () => <span aria-hidden="true" className="ml-0.5 text-negative">*</span>;

const FieldError = ({ children }) => (
  <span className="mt-1.5 flex items-center gap-1.5 text-[13px] text-negative">
    <FiAlertCircle size={13} aria-hidden="true" className="shrink-0" /> {children}
  </span>
);

function FormSection({ step, title, hint, children }) {
  return (
    <section className="rounded-2xl border border-line bg-panel p-4 sm:p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-dark text-[13px] font-medium text-brand-white dark:bg-brand-gold dark:text-brand-dark">{step}</span>
        <div className="min-w-0">
          <h4 className="text-base font-medium leading-tight text-ink">{title}</h4>
          {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function MemberFormModal({ isOpen, isEditing, initialData, onClose, onSaved, onShowAlert }) {
  const [formData, setFormData] = useState(initialData || defaultForm);
  const [profilePic, setProfilePic] = useState(null);
  const [faceImage, setFaceImage] = useState(null);
  const [capturedFaceViews, setCapturedFaceViews] = useState([]);
  // Photo being taken: { status: 'idle' | 'checking' | 'failed', messages: [] }
  // ('checking' while the webcam adjusts and the photo is checked; 'failed'
  // when the photo was too dark, blurry, or had no face or several faces).
  const [faceCheck, setFaceCheck] = useState({ status: 'idle', messages: [] });
  // Existing members whose face looks like the new photos: { status: 'idle' |
  // 'checking' | 'done' | 'offline', matches: [], confirmed: bool }.
  const [lookAlikes, setLookAlikes] = useState({ status: 'idle', matches: [], confirmed: false });
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editorScale, setEditorScale] = useState(1.2);
  const [invalidFields, setInvalidFields] = useState({});
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const editorRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const cameraStartedAtRef = useRef(0);
  // Name and phone the admin was already warned about (pressing Save again saves).
  const sameNameWarnedRef = useRef('');
  const initialSnapshotRef = useRef('');

  // Sync initialData when modal opens
  React.useEffect(() => {
    if (isOpen) {
      const initial = initialData ? {
        id: initialData.id || '',
        firstName: initialData.firstName || initialData.first_name || '',
        lastName: initialData.lastName || initialData.last_name || '',
        email: initialData.email || '',
        phone: initialData.phone || '',
        address: initialData.address || '',
        plan: initialData.plan || 'Walk-in',
        status: initialData.status || 'Active',
        dob: initialData.dob || '',
        height: initialData.height || '',
        weight: initialData.weight || '',
        bodyType: initialData.bodyType || initialData.body_type || '',
        profilePicUrl: initialData.profilePicUrl || initialData.profile_pic || null,
        enrolledFaceId: initialData.enrolledFaceId || initialData.enrolled_face_id || null
      } : defaultForm;
      setFormData(initial);
      setInvalidFields({});
      setHasAttemptedSubmit(false);
      setProfilePic(null);
      setEditorScale(1.2);
      const initialFaceImage = isEditing && (initialData?.enrolledFaceId || initialData?.enrolled_face_id) ? 'existing_data' : null;
      setFaceImage(initialFaceImage);
      setCapturedFaceViews([]);
      setFaceCheck({ status: 'idle', messages: [] });
      setLookAlikes({ status: 'idle', matches: [], confirmed: false });
      initialSnapshotRef.current = JSON.stringify({ form: initial, faceImage: initialFaceImage, capturedFaceViews: [] });
      setIsCameraActive(false);
    }
  }, [isOpen, initialData, isEditing]);

  // The webcam is kept here, not only on the <video>, so it can always be
  // turned off: when the form closes, when the owner leaves the page, or when
  // the camera answers only after the form is already gone.
  const cameraStreamRef = useRef(null);
  const isMountedRef = useRef(false);
  const releaseCamera = () => {
    cameraStreamRef.current?.getTracks().forEach(track => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const stopCamera = () => {
    releaseCamera();
    setIsCameraActive(false);
  };

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      releaseCamera(); // leaving the page while capturing a face
    };
  }, []);

  React.useEffect(() => {
    if (!isOpen) releaseCamera(); // the form was closed in any way
  }, [isOpen]);

  const startCamera = async () => {
    if (faceImage === 'existing_data') {
      setFaceImage(null);
      setCapturedFaceViews([]);
    }
    setFaceCheck({ status: 'idle', messages: [] });

    // Browsers only offer the camera on a secure address (https or localhost).
    // Opened by the computer's network address (http://192.168…) it is simply
    // missing, whatever the permission says.
    if (!navigator.mediaDevices?.getUserMedia) {
      onShowAlert('Camera Unavailable', `The browser turns the camera off on this address (${window.location.host}). Open the system as http://localhost:${window.location.port || '80'} on the computer the camera is plugged into, or serve it over https.`, 'error');
      return;
    }

    setIsCameraActive(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      if (!isMountedRef.current) {
        // The page was left while the browser was still asking for the camera.
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      releaseCamera(); // never leave an earlier stream running
      cameraStreamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      cameraStartedAtRef.current = Date.now();
    } catch (error) {
      setIsCameraActive(false);
      onShowAlert('Camera Error', cameraErrorMessage(error), 'error');
    }
  };

  // Take the next face photo. It is kept unless it is too dark, too blurry, or
  // has no face or several faces (faceQuality.js). Distance and head angle
  // never reject a photo.
  const captureFace = async () => {
    if (!videoRef.current || !canvasRef.current || faceCheck.status === 'checking') return;
    const view = FACE_CAPTURE_VIEWS[capturedFaceViews.length];
    if (!view) return;

    const settle = CAMERA_SETTLE_MS - (Date.now() - cameraStartedAtRef.current);
    if (settle > 0) {
      setFaceCheck({ status: 'checking', messages: ['Camera adjusting to the light…'] });
      await wait(settle);
    }
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) {
      setFaceCheck({ status: 'idle', messages: [] });
      return;
    }
    const ctx = canvas.getContext('2d');
    const size = Math.min(video.videoWidth, video.videoHeight);
    const xOff = (video.videoWidth - size) / 2;
    const yOff = (video.videoHeight - size) / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(video, xOff, yOff, size, size, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL('image/png');

    // A dark or blurry photo is not kept: the camera stays open for another try.
    setFaceCheck({ status: 'checking', messages: ['Checking the photo…'] });
    const check = await checkFacePhoto(photo, view.label);
    if (check.blocked) {
      setFaceCheck({ status: 'failed', messages: check.messages });
      return;
    }

    if (capturedFaceViews.length + 1 === FACE_CAPTURE_VIEWS.length) {
      setFaceImage(null);
      // All photos taken: compare them with every enrolled member, so a
      // duplicate record or a look-alike is caught before saving.
      const allPhotos = [...capturedFaceViews, photo];
      setLookAlikes({ status: 'checking', matches: [], confirmed: false });
      findLookAlikes(allPhotos, isEditing ? formData.id : null).then(result => {
        setLookAlikes({ status: result.offline ? 'offline' : 'done', matches: result.matches, confirmed: false });
      });
    }
    setCapturedFaceViews(views => [...views, photo]);
    setFaceCheck({ status: 'idle', messages: [] });
    stopCamera();
  };

  const retakeFacePhotos = () => {
    setCapturedFaceViews([]);
    setLookAlikes({ status: 'idle', matches: [], confirmed: false });
    startCamera();
  };

  const combineFaceViews = async () => {
    const images = await Promise.all(capturedFaceViews.map(source => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('A captured face image could not be loaded.'));
      image.src = source;
    })));
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 300 * images.length;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the face enrollment image.');
    images.forEach((image, index) => context.drawImage(image, 0, index * 300, 300, 300));
    return canvas.toDataURL('image/png');
  };

  const getCroppedBlob = () => new Promise(resolve => {
    if (editorRef.current) {
      editorRef.current.getImageScaledToCanvas().toBlob(blob => resolve(blob), 'image/jpeg', 0.8);
    } else resolve(null);
  });

  const getFrontViewBlob = () => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Could not prepare the front-view profile picture.'));
        return;
      }
      context.drawImage(image, 0, 0);
      canvas.toBlob(blob => blob
        ? resolve(blob)
        : reject(new Error('Could not create the front-view profile picture.')), 'image/jpeg', 0.85);
    };
    image.onerror = () => reject(new Error('The captured front view could not be loaded.'));
    image.src = capturedFaceViews[0];
  });

  const handleSave = async (e) => {
    e.preventDefault();
    const hasExistingEnrollment = faceImage === 'existing_data';
    const hasNewEnrollment = capturedFaceViews.length === FACE_CAPTURE_VIEWS.length;
    if (!hasExistingEnrollment && !hasNewEnrollment) {
      onShowAlert('Face Capture Required', `Capture all ${FACE_CAPTURE_VIEWS.length} face views (${FACE_CAPTURE_VIEWS.map(view => view.label.toLowerCase()).join(', ')}) before saving this member.`, 'error');
      return;
    }

    // Same full name (new members) or same phone number (new or edited) as an
    // existing member: usually the same person entered twice (a face check
    // alone misses this when the old photo is poor). Warned once; pressing
    // Save again saves, since relatives can share a phone.
    const fullName = isEditing ? '' : `${formData.firstName || ''} ${formData.lastName || ''}`.trim().toLowerCase().replace(/\s+/g, ' ');
    const phone = String(formData.phone || '').replace(/\D/g, '');
    const duplicateKey = `${fullName}|${phone}`;
    if ((fullName || phone) && sameNameWarnedRef.current !== duplicateKey) {
      try {
        const { data } = await api.get('/members');
        const others = (Array.isArray(data) ? data : data?.data || []).filter(member => String(member.id) !== String(formData.id));
        const nameOf = member => `${member.first_name || ''} ${member.last_name || ''}`.trim();
        const sameName = fullName ? others.filter(member => nameOf(member).toLowerCase().replace(/\s+/g, ' ') === fullName) : [];
        const samePhone = phone ? others.filter(member => String(member.phone || '').replace(/\D/g, '') === phone) : [];
        const problems = [];
        if (sameName.length > 0) {
          problems.push(`A member named ${formData.firstName} ${formData.lastName} already exists (${sameName.map(m => `#${m.id}`).join(', ')}).`);
        }
        if (samePhone.length > 0) {
          problems.push(`The phone number ${formData.phone} is already used by ${samePhone.map(m => `${nameOf(m)} (#${m.id})`).join(', ')}.`);
        }
        if (problems.length > 0) {
          sameNameWarnedRef.current = duplicateKey;
          onShowAlert(
            'Possible Duplicate Member',
            `${problems.join(' ')} If it is the same person, cancel and edit that member instead. If it is a different person, press Save again.`,
            'error',
          );
          return;
        }
      } catch {
        // Could not load members: do not block saving.
      }
    }

    if (hasNewEnrollment && lookAlikes.status === 'checking') {
      onShowAlert('Please Wait', 'Still comparing the face with existing members. Try again in a few seconds.', 'error');
      return;
    }
    if (hasNewEnrollment && lookAlikes.matches.length > 0 && !lookAlikes.confirmed) {
      const names = lookAlikes.matches.map(match => `${match.name} (#${match.member_id})`).join(', ');
      onShowAlert(
        'Possible Duplicate Member',
        `This face looks like ${names}. If it is the same person, cancel and edit that member instead. If not, tick "This is a different person" under the face photos, then save.`,
        'error',
      );
      return;
    }

    setIsSaving(true);
    try {
      const fd = new FormData();
      fd.append('first_name', formData.firstName || formData.first_name || '');
      fd.append('last_name', formData.lastName || formData.last_name || '');
      fd.append('email', formData.email || '');
      fd.append('phone', formData.phone || '');
      fd.append('address', formData.address || '');
      fd.append('plan', formData.plan || 'Walk-in');
      fd.append('status', formData.status === 'Inactive' ? 'Inactive' : 'Active');
      fd.append('dob', formData.dob || '');
      fd.append('height', formData.height || '');
      fd.append('weight', formData.weight || '');
      fd.append('body_type', formData.bodyType || '');
      if (profilePic && editorRef.current) {
        const blob = await getCroppedBlob();
        if (blob) fd.append('profile_pic', blob, 'profile.jpg');
      } else if (profilePic) {
        fd.append('profile_pic', profilePic);
      } else if (hasNewEnrollment) {
        const frontViewBlob = await getFrontViewBlob();
        fd.append('profile_pic', frontViewBlob, 'profile-front.jpg');
      }

      if (hasNewEnrollment) {
        fd.append('enrolled_face_id', await combineFaceViews());
      }
      if (isEditing) {
        fd.append('_method', 'PUT');
        await api.post(`/members/${formData.id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.post('/members', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      aiEngineFetch('/refresh_ai', { method: 'POST' }).catch(() => {});
      onShowAlert('Member saved', 'Their profile is up to date.', 'success');
      stopCamera();
      onSaved();
      onClose();
    } catch (error) {
      if (error.response?.data?.errors) {
        const msgs = Object.values(error.response.data.errors).flat().join('\n');
        onShowAlert('Please check', msgs, 'error');
      } else if (error.response?.data?.message) {
        onShowAlert("Couldn't save", error.response.data.message, 'error');
      } else {
        onShowAlert("Couldn't save", 'Check your connection and try again.', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleNameChange = (e, field) => {
    const value = e.target.value.replace(/[^\p{L}\p{M}\s'-]/gu, '');
    const normalizedValue = field === 'firstName'
      ? value.toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => `${separator}${letter.toLocaleUpperCase()}`)
      : value;
    setFormData({ ...formData, [field]: normalizedValue });
  };
  const handlePhoneChange = (e) => {
    setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '').slice(0, 11) });
  };
  const handleAddressChange = (e) => {
    const value = e.target.value.replace(/[^\p{L}\p{M}\d\s,'#./-]/gu, '');
    setFormData({
      ...formData,
      address: value.toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => `${separator}${letter.toLocaleUpperCase()}`),
    });
  };
  const trackFieldValidity = (field, input) => {
    if (!hasAttemptedSubmit) return;
    setInvalidFields(previous => ({ ...previous, [field]: !input.checkValidity() }));
  };

  const inputClass = fieldClass;
  const getInputClass = field => `${fieldClass}${invalidFields[field] ? ' !border-negative !ring-2 !ring-negative/20' : ''}`;
  const bmiData = getBmiInfo(formData.height, formData.weight);
  const isDirty = Boolean(profilePic)
    || JSON.stringify({ form: formData, faceImage, capturedFaceViews }) !== initialSnapshotRef.current;
  const unsavedChangesGuard = useUnsavedChangesGuard(isOpen && isDirty);
  const requestClose = () => unsavedChangesGuard.requestClose(() => {
    stopCamera();
    onClose();
  });

  if (!isOpen) return null;

  const phoneLength = (formData.phone || '').length;

  return (
    <>
    <div className="animate-fade-in fixed inset-0 z-60 flex items-center justify-center bg-brand-dark/60 p-0 backdrop-blur-sm sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-form-title"
        className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex w-full max-w-4xl flex-col overflow-hidden border-line sm:max-h-[92vh] h-dvh max-h-none rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border bg-panel shadow-2xl"
      >

        {/* Hide the number input spinner arrows */}
        <style>{`
          input[type='number']::-webkit-inner-spin-button,
          input[type='number']::-webkit-outer-spin-button {
            -webkit-appearance: none;
            margin: 0;
          }
          input[type='number'] {
            -moz-appearance: textfield;
          }
        `}</style>

        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-line py-3.5 pl-6 pr-4">
          <div className="min-w-0">
            <h3 id="member-form-title" className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-ink">
              <span className="flex shrink-0 items-center text-black dark:text-neutral-300">
                {isEditing ? <FiEdit2 size={17} /> : <FiUserPlus size={18} />}
              </span>
              {isEditing ? 'Edit member' : 'Register member'}
            </h3>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={isSaving}
            aria-label="Close member form"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-hover text-muted hover:bg-negative-soft hover:text-negative disabled:opacity-50"
          >
            <FiX size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto bg-canvas p-4 sm:p-6">
          <FormSection step={1} title="Photos" hint="Profile photo and face photos for check-in.">
            <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2">
              {/* Profile photo */}
              <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
                <div>
                  <h4 className="text-[15px] font-medium text-ink">Profile photo</h4>
                  <p className="mt-0.5 text-[13px] text-muted">Optional. If empty, we use the front face photo.</p>
                </div>
                {profilePic ? (
                  <div className="flex w-full flex-1 flex-col items-center justify-center gap-4">
                    <div className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-full ring-4 ring-brand-gold/40">
                      <AvatarEditor ref={editorRef} image={profilePic} width={150} height={150} border={0} borderRadius={75} color={[255,255,255,0.6]} scale={editorScale} rotate={0} />
                    </div>
                    <div className="flex w-full max-w-52 items-center gap-2.5 text-muted">
                      <span aria-hidden="true" className="text-sm">−</span>
                      <input type="range" min="1" max="3" step="0.01" value={editorScale} onChange={e => setEditorScale(parseFloat(e.target.value))} aria-label="Zoom profile photo" className="w-full cursor-pointer accent-brand-gold" />
                      <span aria-hidden="true" className="text-sm">+</span>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => { setProfilePic(null); setEditorScale(1.2); }}>Choose a different photo</Button>
                  </div>
                ) : (
                  <label className="group flex flex-1 cursor-pointer flex-col items-center justify-center gap-3">
                    <span className="h-28 w-28 overflow-hidden rounded-full border-2 border-dashed border-line-strong bg-field transition-[border-color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:border-focus">
                      {formData.profilePicUrl ? (
                        <img src={formData.profilePicUrl} alt="Current profile" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-black dark:text-neutral-300">
                          <FiUpload size={22} />
                        </span>
                      )}
                    </span>
                    {/* Looks like the camera card's outline button; the whole label opens the file picker. */}
                    <span className="btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-panel px-5 py-2.5 text-sm font-semibold text-ink-2 group-hover:border-line-strong group-hover:bg-field group-hover:text-ink">
                      <FiUpload size={16} aria-hidden="true" /> {formData.profilePicUrl ? 'Upload a new photo' : 'Upload a photo'}
                    </span>
                    <input type="file" accept="image/*" className="sr-only" onChange={e => { setProfilePic(e.target.files[0]); setEditorScale(1.2); }} />
                  </label>
                )}
              </div>

              {/* Face photos for check-in */}
              <CameraCapture
                isCameraActive={isCameraActive}
                faceImage={faceImage}
                capturedViews={capturedFaceViews}
                captureViews={FACE_CAPTURE_VIEWS}
                videoRef={videoRef}
                canvasRef={canvasRef}
                onStart={startCamera}
                onCapture={captureFace}
                onStop={stopCamera}
                onRetake={retakeFacePhotos}
                checkStatus={faceCheck.status}
                checkMessages={faceCheck.messages}
                lookAlikes={lookAlikes}
                onConfirmDifferentPerson={confirmed => setLookAlikes(current => ({ ...current, confirmed }))}
              />
            </div>
          </FormSection>

          <form id="memberForm" className="space-y-4" onSubmit={handleSave} onInvalidCapture={event => {
            // Our own message shows under each field, so hide the browser's bubble
            // (the save is still blocked) and move to the first field to fix.
            event.preventDefault();
            const firstInvalid = event.currentTarget.querySelector(':invalid');
            if (firstInvalid === event.target) {
              event.target.focus();
              event.target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
            setHasAttemptedSubmit(true);
            const field = event.target.name;
            if (field) setInvalidFields(previous => ({ ...previous, [field]: true }));
          }}>
            <FormSection step={2} title="Personal details" hint="To find and contact the member.">
              {/* Phone: first and last name side by side; the other fields use the full width. */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-2 md:gap-x-4 lg:grid-cols-3">
                <label className="block min-w-0">
                  <span className={labelClass}>First name<Required /></span>
                  <input name="firstName" type="text" required value={formData.firstName} onChange={e => { handleNameChange(e, 'firstName'); trackFieldValidity('firstName', e.currentTarget); }} aria-invalid={Boolean(invalidFields.firstName)} className={getInputClass('firstName')} placeholder="Juan" />
                  {invalidFields.firstName && <FieldError>Enter the member's first name.</FieldError>}
                </label>
                <label className="block min-w-0">
                  <span className={labelClass}>Last name<Required /></span>
                  <input name="lastName" type="text" required value={formData.lastName} onChange={e => { handleNameChange(e, 'lastName'); trackFieldValidity('lastName', e.currentTarget); }} aria-invalid={Boolean(invalidFields.lastName)} className={getInputClass('lastName')} placeholder="Dela Cruz" />
                  {invalidFields.lastName && <FieldError>Enter the member's last name.</FieldError>}
                </label>
                <label className="block col-span-2 md:col-span-1">
                  <span className={labelClass}>Email<Required /></span>
                  <input name="email" type="email" required value={formData.email} onChange={e => { setFormData({...formData, email: e.target.value}); trackFieldValidity('email', e.currentTarget); }} aria-invalid={Boolean(invalidFields.email)} className={getInputClass('email')} placeholder="juan@email.com" />
                  {invalidFields.email && <FieldError>Enter a valid email address.</FieldError>}
                </label>
                <label className="block col-span-2 md:col-span-1 lg:col-span-2">
                  <span className={labelClass}>Address<Required /></span>
                  <input name="address" type="text" required value={formData.address} onChange={e => { handleAddressChange(e); trackFieldValidity('address', e.currentTarget); }} aria-invalid={Boolean(invalidFields.address)} className={getInputClass('address')} placeholder="123 Gym Street, Tagoloan" />
                  {invalidFields.address && <FieldError>Enter the member's address.</FieldError>}
                </label>
                <label className="block col-span-2 md:col-span-1">
                  <span className="mb-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-medium capitalize text-ink-2">Phone number<Required /></span>
                    <span className={`text-xs tabular-nums ${phoneLength === 11 ? 'text-positive' : 'text-muted'}`}>{phoneLength} of 11 digits</span>
                  </span>
                  <input name="phone" type="tel" inputMode="numeric" pattern="09[0-9]{9}" maxLength={11} required value={formData.phone || ''} onChange={e => { handlePhoneChange(e); trackFieldValidity('phone', e.currentTarget); }} aria-invalid={Boolean(invalidFields.phone)} className={`${getInputClass('phone')} tabular-nums`} placeholder="09123456789" />
                  {invalidFields.phone && <FieldError>Enter an 11-digit mobile number that starts with 09.</FieldError>}
                </label>
                {isEditing && (
                  <label className="block col-span-2 md:col-span-1">
                    <span className={labelClass}>Member status</span>
                    <StyledSelect
                      value={formData.status === 'Inactive' ? 'Inactive' : 'Active'}
                      onChange={e => setFormData({ ...formData, status: e.target.value })}
                      aria-label="Member status"
                      className={inputClass}
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </StyledSelect>
                    <span className="mt-1.5 block text-xs text-muted">
                      Set automatically: Inactive after 1 month without a visit, Active again on check-in.
                    </span>
                  </label>
                )}
              </div>
            </FormSection>

            <FormSection step={3} title="Body measurements" hint="For the BMI and the coach's program.">
              {/* Phone: height and weight side by side; the other fields use the full width. */}
              <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 md:grid-cols-2 md:gap-x-4 lg:grid-cols-5">
                <label className="block col-span-2 md:col-span-1">
                  <span className={labelClass}>Date <span className="normal-case">of</span> Birth<Required /></span>
                  <DatePicker
                    label="Date of birth"
                    startView="year"
                    yearNote="Members must be at least 10 years old."
                    invalidText="The date of birth is outside the allowed ages."
                    name="dob"
                    required
                    min={yearsAgo(100)}
                    max={yearsAgo(10)}
                    value={formData.dob || ''}
                    onChange={dob => {
                      setFormData({ ...formData, dob });
                      if (hasAttemptedSubmit) setInvalidFields(previous => ({ ...previous, dob: !(dob >= yearsAgo(100) && dob <= yearsAgo(10)) }));
                    }}
                    aria-invalid={Boolean(invalidFields.dob)}
                    className={getInputClass('dob')}
                  />
                  {invalidFields.dob && (
                    <FieldError>{formData.dob ? 'Check the date of birth. A member must be at least 10 years old.' : 'Choose the date of birth.'}</FieldError>
                  )}
                </label>
                <label className="block min-w-0">
                  <span className={labelClass}>Height <span className="normal-case">(cm)</span><Required /></span>
                  <input name="height" type="number" min="50" max="250" step="any" required value={formData.height || ''} onChange={e => { setFormData({...formData, height: e.target.value}); trackFieldValidity('height', e.currentTarget); }} aria-invalid={Boolean(invalidFields.height)} className={`${getInputClass('height')} tabular-nums`} placeholder="170" />
                  {invalidFields.height && <FieldError>Enter the height in cm, from 50 to 250.</FieldError>}
                  {Number(formData.height) > 0 && (
                    <span className="mt-1.5 block text-xs text-muted">
                      About {Math.floor(Math.round(Number(formData.height) / 2.54) / 12)} ft {Math.round(Number(formData.height) / 2.54) % 12} in
                    </span>
                  )}
                </label>
                <label className="block min-w-0">
                  <span className={labelClass}>Weight <span className="normal-case">(kg)</span><Required /></span>
                  <input name="weight" type="number" min="20" max="300" step="any" required value={formData.weight || ''} onChange={e => { setFormData({...formData, weight: e.target.value}); trackFieldValidity('weight', e.currentTarget); }} aria-invalid={Boolean(invalidFields.weight)} className={`${getInputClass('weight')} tabular-nums`} placeholder="65" />
                  {invalidFields.weight && <FieldError>Enter the weight in kg, from 20 to 300.</FieldError>}
                </label>
                <label className="block col-span-2 md:col-span-1">
                  <span className={labelClass}>Body type<Required /></span>
                  <StyledSelect
                    name="bodyType"
                    required
                    value={formData.bodyType || ''}
                    onChange={e => {
                      setFormData({ ...formData, bodyType: e.target.value });
                      if (hasAttemptedSubmit) setInvalidFields(previous => ({ ...previous, bodyType: !e.target.value }));
                    }}
                    aria-invalid={Boolean(invalidFields.bodyType)}
                    className={getInputClass('bodyType')}
                  >
                    <option value="" disabled>Choose a body type</option>
                    <option value="Ectomorph">Ectomorph (lean, slim build)</option>
                    <option value="Mesomorph">Mesomorph (muscular, medium build)</option>
                    <option value="Endomorph">Endomorph (wider, heavier build)</option>
                  </StyledSelect>
                  {invalidFields.bodyType && <FieldError>Choose a body type.</FieldError>}
                </label>

                <div className="block min-w-0 col-span-2 md:col-span-1">
                  <span className={labelClass}>Body mass index</span>
                  <div aria-live="polite" className={`flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors duration-200 ${bmiData.color}`}>
                    <span className="min-w-0 truncate text-sm font-medium">{bmiData.label === 'Need Data' ? 'Add height and weight' : bmiData.label}</span>
                    <span className="shrink-0 text-sm font-medium tabular-nums">{bmiData.value === 'N/A' ? '—' : bmiData.value}</span>
                  </div>
                </div>
              </div>
            </FormSection>
          </form>
        </div>

        {/* Footer */}
        {/* One row: Cancel on the left, Save filling the rest (on a phone). */}
        <div className="flex items-center gap-2 border-t border-line px-4 py-3.5 sm:justify-end sm:px-6">
          <Button variant="outline" size="lg" onClick={requestClose} disabled={isSaving} className="shrink-0">Cancel</Button>
          <Button
            form="memberForm"
            type="submit"
            size="lg"
            disabled={isSaving || (phoneLength > 0 && phoneLength < 11)}
            icon={isSaving ? <FiLoader className="animate-spin" size={18} /> : <FiSave size={18} />}
            className="min-w-0 flex-1 sm:flex-none"
          >
            {isSaving ? 'Saving…' : (isEditing ? 'Save changes' : 'Save member')}
          </Button>
        </div>
      </div>
    </div>
    {unsavedChangesGuard.dialog}
    </>
  );
}

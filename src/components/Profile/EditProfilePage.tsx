import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { useExtendedProfile, type ExtendedProfileData } from '../../hooks/useExtendedProfile';
import { useProfile, type ExtendedProfile } from '../../hooks/useProfile';
import { useTop8 } from '../../hooks/useTop8';
import { Navbar } from '../Shared/Navbar';
import { Top8Editor } from './Top8Editor';
import { WavlakeSearch } from '../Music/WavlakeSearch';
import { changedFields } from '../../utils/profileContent';
import { loadedFrom, moveItem, sameData, type Loaded } from '../../utils/addressable';
import { uploadToBlossom } from '../../services/blossom';

type Track = { title: string; url: string; link?: string };

const tracksOf = (music: ExtendedProfileData['music']): Track[] =>
  Array.isArray(music) ? music : music ? [music] : [];

/** One form field. */
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="form-group">
    <span className="form-label">{label}</span>
    {children}
  </label>
);

const EditProfilePage = () => {
  const { user, ndk } = useNostr();
  const ext = useExtendedProfile(user?.pubkey);
  const {
    profile: basicProfile,
    loading: basicLoading,
    publishProfile: publishBasic,
  } = useProfile(user?.pubkey);
  const top8 = useTop8(user?.pubkey);
  const navigate = useNavigate();

  // Each part is filled once from what loaded, and again only while untouched (a late answer never replaces typing,
  // E8). `*From` is the copy the form was filled from: the save is built on it and refused when the relays now hold
  // another one.
  const [basicFormData, setBasicFormData] = useState<ExtendedProfile>({});
  const [basicFrom, setBasicFrom] = useState<ExtendedProfile | null>(null);
  const [basicTouched, setBasicTouched] = useState(false);

  const [extFormData, setExtFormData] = useState<ExtendedProfileData>({});
  const [extBase, setExtBase] = useState<ExtendedProfileData>({});
  const [extFrom, setExtFrom] = useState<Loaded | undefined>(undefined);
  const [extTouched, setExtTouched] = useState(false);

  const [top8Edit, setTop8Edit] = useState<string[] | null>(null);
  const [top8Base, setTop8Base] = useState<string[]>([]);
  const [top8From, setTop8From] = useState<Loaded | undefined>(undefined);
  const [top8Touched, setTop8Touched] = useState(false);

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<'' | 'image' | 'banner'>('');

  useEffect(() => {
    if (basicTouched || !basicProfile) return;
    setBasicFormData(basicProfile);
    setBasicFrom(basicProfile);
  }, [basicProfile, basicTouched]);

  useEffect(() => {
    if (extTouched || ext.status !== 'loaded') return;
    const data: ExtendedProfileData = ext.data ?? {};
    setExtFormData(data);
    setExtBase(data);
    setExtFrom(loadedFrom(ext.event));
  }, [ext.status, ext.data, ext.event, extTouched]);

  useEffect(() => {
    if (top8Touched || (top8.status !== 'loaded' && top8.status !== 'cached')) return;
    setTop8Edit(top8.pubkeys);
    setTop8Base(top8.pubkeys);
    setTop8From(top8.loaded);
  }, [top8.status, top8.pubkeys, top8.loaded, top8Touched]);

  const editBasic = (patch: Partial<ExtendedProfile>) => {
    setBasicTouched(true);
    setBasicFormData((prev) => ({ ...prev, ...patch }));
  };
  const editExt = (patch: Partial<ExtendedProfileData>) => {
    setExtTouched(true);
    setExtFormData((prev) => ({ ...prev, ...patch }));
  };
  const editInterest = (key: keyof NonNullable<ExtendedProfileData['interests']>, v: string) =>
    editExt({ interests: { ...extFormData.interests, [key]: v } });

  const extReady = ext.status === 'loaded' && extFrom !== undefined;
  const basicDirty = Object.keys(changedFields(basicFrom, basicFormData)).length > 0;
  const extDirty = extReady && !sameData(extFormData, extBase);
  const top8Dirty = top8Edit !== null && !sameData(top8Edit, top8Base);
  const dirty = basicDirty || extDirty || top8Dirty;

  // Leaving with unsaved changes asks first (the Top 8 used to be lost silently after "Save Changes").
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  const leave = (to: string) => {
    if (dirty && !confirm('You have changes that are not saved. Leave without saving?')) return;
    navigate(to);
  };

  const handleSave = async () => {
    if (saving) return;
    // Never save a part that hasn't loaded: an empty form would replace the real copy. Each save also re-reads its
    // copy from the relays and refuses when one exists that the form wasn't loaded from.
    if (basicLoading) {
      alert('Your profile is still loading. Nothing was saved; try again in a moment.');
      return;
    }
    setSaving(true);
    try {
      // 1. Profile (kind 0) first: if it is refused (it says why), nothing else is sent, so a save is never half
      //    done in the other order.
      const saved: string[] = [];
      const failed: string[] = [];
      if (basicDirty) {
        const result = await publishBasic(basicFormData, basicFrom);
        if (result === 'reloaded') setBasicTouched(false); // refill from the relays' copy
        if (result !== 'saved') return;
        saved.push('profile');
        setBasicTouched(false);
      }

      // 2. Extended details (kind 30001), only when changed.
      if (extDirty) {
        try {
          await ext.publish(extFormData, extFrom);
          saved.push('extended details');
          setExtTouched(false);
        } catch (e) {
          failed.push(`Extended details: ${(e as Error).message}`);
          if ((e as { latest?: unknown }).latest) setExtTouched(false); // refill from the relays' copy
        }
      }

      // 3. Top 8 (kind 30000), only when changed.
      if (top8Dirty && top8Edit) {
        try {
          await top8.saveTop8(top8Edit, top8From);
          saved.push('Top 8');
          setTop8Touched(false);
        } catch (e) {
          failed.push(`Top 8: ${(e as Error).message}`);
          if ((e as { latest?: unknown }).latest) setTop8Touched(false);
        }
      }

      if (failed.length) {
        alert(
          `${saved.length ? `Saved: ${saved.join(', ')}.\n\n` : ''}Not saved:\n${failed.join('\n')}`
        );
        return;
      }
      dirtyRef.current = false;
      alert('All changes saved!');
      navigate(`/p/${user?.pubkey}`);
    } finally {
      setSaving(false);
    }
  };

  const upload = async (field: 'image' | 'banner', file: File | undefined) => {
    if (!file || !ndk) return;
    setUploading(field);
    try {
      // The user's own media servers (kind 10063), the defaults when they have none.
      const { url } = await uploadToBlossom(ndk, file);
      editBasic(field === 'image' ? { image: url } : { banner: url });
    } catch (e) {
      alert(`Upload failed: ${(e as Error).message}`);
    } finally {
      setUploading('');
    }
  };

  if (!user) {
    return (
      <div style={{ padding: 20 }}>
        <h2>Please sign in</h2>
        <p>Sign in to edit your profile.</p>
        <Link to="/">Go to sign in</Link>
      </div>
    );
  }

  if (basicLoading && !basicProfile) return <div>Loading Profile Data...</div>;

  const musicList = tracksOf(extFormData.music);
  const extLocked = !extReady;

  return (
    <div className="edit-profile-container">
      <Navbar />
      <div className="edit-header">
        <h2>Edit Your Profile</h2>
        <div className="edit-nav">
          <button onClick={() => leave(`/p/${user?.pubkey}`)}>Back to Profile</button>
          <button onClick={() => leave('/edit-layout')} style={{ background: '#cce5ff' }}>
            Customize Design
          </button>
          <button onClick={handleSave} className="save-btn" disabled={saving}>
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      <div className="edit-body">
        <div className="edit-section">
          <h3>Basic Information</h3>
          <Field label="Display Name">
            <input
              type="text"
              value={basicFormData.displayName || ''}
              onChange={(e) => editBasic({ displayName: e.target.value })}
              placeholder="Your display name"
            />
          </Field>
          <Field label="Name / Username">
            <input
              type="text"
              value={basicFormData.name || ''}
              onChange={(e) => editBasic({ name: e.target.value })}
              placeholder="Handle"
            />
          </Field>
          <div className="form-group">
            <span className="form-label">Profile Picture</span>
            <div className="media-row">
              {basicFormData.image ? (
                <img
                  className="media-preview pic"
                  src={basicFormData.image}
                  alt="Profile picture preview"
                />
              ) : (
                <div className="media-preview pic empty">none</div>
              )}
              <div className="media-inputs">
                <input
                  type="url"
                  aria-label="Profile picture URL"
                  value={basicFormData.image || ''}
                  onChange={(e) => editBasic({ image: e.target.value })}
                  placeholder="https://..."
                />
                <label className="upload-btn">
                  {uploading === 'image' ? 'Uploading...' : 'Upload picture'}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    disabled={!!uploading}
                    onChange={(e) => upload('image', e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>
          </div>
          <div className="form-group">
            <span className="form-label">Banner</span>
            <div className="media-row column">
              {basicFormData.banner ? (
                <img
                  className="media-preview banner"
                  src={basicFormData.banner}
                  alt="Banner preview"
                />
              ) : (
                <div className="media-preview banner empty">no banner</div>
              )}
              <div className="media-inputs">
                <input
                  type="url"
                  aria-label="Banner URL"
                  value={basicFormData.banner || ''}
                  onChange={(e) => editBasic({ banner: e.target.value })}
                  placeholder="https://..."
                />
                <label className="upload-btn">
                  {uploading === 'banner' ? 'Uploading...' : 'Upload banner'}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    disabled={!!uploading}
                    onChange={(e) => upload('banner', e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>
          </div>
          <Field label="About Me">
            <textarea
              value={basicFormData.about || ''}
              onChange={(e) => editBasic({ about: e.target.value })}
              placeholder="Tell the world about yourself..."
            />
          </Field>
          <Field label="NIP-05 (verified address)">
            <input
              type="text"
              value={(basicFormData.nip05 as string) || ''}
              onChange={(e) => editBasic({ nip05: e.target.value })}
              placeholder="you@example.com"
            />
          </Field>
          <Field label="Lightning Address">
            <input
              type="text"
              value={(basicFormData.lud16 as string) || ''}
              onChange={(e) => editBasic({ lud16: e.target.value })}
              placeholder="you@wallet.com"
            />
          </Field>
          <Field label="Website">
            <input
              type="url"
              value={(basicFormData.website as string) || ''}
              onChange={(e) => editBasic({ website: e.target.value })}
              placeholder="https://..."
            />
          </Field>
        </div>

        <fieldset className="edit-section" disabled={extLocked}>
          <h3>Extended Details</h3>
          {extLocked && (
            <div className="locked-note" role="status">
              {ext.status === 'error'
                ? "Your extended details couldn't be read, so they can't be changed right now. Reload to try again."
                : 'Loading your extended details...'}
            </div>
          )}
          <Field label="Headline / Status">
            <input
              type="text"
              value={extFormData.headline || ''}
              onChange={(e) => editExt({ headline: e.target.value })}
              placeholder="e.g. Coding the future"
            />
          </Field>
          <Field label="Gender">
            <select
              value={extFormData.gender || ''}
              onChange={(e) => editExt({ gender: e.target.value })}
              style={{ padding: '8px', fontFamily: 'monospace' }}
            >
              <option value="">Select Gender</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Other">Other</option>
            </select>
          </Field>
          <Field label="City">
            <input
              type="text"
              value={extFormData.city || ''}
              onChange={(e) => editExt({ city: e.target.value })}
            />
          </Field>
          <Field label="State / Region">
            <input
              type="text"
              value={extFormData.region || ''}
              onChange={(e) => editExt({ region: e.target.value })}
            />
          </Field>
          <Field label="Country">
            <input
              type="text"
              value={extFormData.country || ''}
              onChange={(e) => editExt({ country: e.target.value })}
            />
          </Field>
          <Field label="Who I'd like to meet">
            <textarea
              value={extFormData.meet || ''}
              onChange={(e) => editExt({ meet: e.target.value })}
            />
          </Field>
        </fieldset>

        <div className="edit-section">
          <Top8Editor
            value={top8Edit}
            status={top8.status}
            onChange={(next) => {
              setTop8Touched(true);
              setTop8Edit(next);
            }}
          />
        </div>

        <fieldset className="edit-section" disabled={extLocked}>
          <h3>Profile Playlist</h3>
          {musicList.length > 0 ? (
            <div style={{ marginBottom: '10px' }}>
              {musicList.map((track, i) => (
                <div key={`${i}-${track.url}`} className="track-row">
                  <span style={{ fontSize: '9pt', fontWeight: 'bold' }}>
                    {i + 1}. {track.title}
                  </span>
                  <span className="track-buttons">
                    <button
                      type="button"
                      aria-label={`Move ${track.title} up`}
                      disabled={i === 0}
                      onClick={() => editExt({ music: moveItem(musicList, i, -1) })}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${track.title} down`}
                      disabled={i === musicList.length - 1}
                      onClick={() => editExt({ music: moveItem(musicList, i, 1) })}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="track-remove"
                      onClick={() => editExt({ music: musicList.filter((_, j) => j !== i) })}
                    >
                      remove
                    </button>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '9pt', color: '#666', marginBottom: '5px' }}>
              No songs selected. Add some below!
            </div>
          )}
          {!extLocked && (
            <WavlakeSearch onSelect={(track: Track) => editExt({ music: [...musicList, track] })} />
          )}
        </fieldset>

        <fieldset className="edit-section" disabled={extLocked}>
          <h3>Interests</h3>
          <Field label="General">
            <textarea
              value={extFormData.interests?.general || ''}
              onChange={(e) => editInterest('general', e.target.value)}
            />
          </Field>
          <Field label="Music">
            <textarea
              value={extFormData.interests?.music || ''}
              onChange={(e) => editInterest('music', e.target.value)}
            />
          </Field>
          <Field label="Movies">
            <textarea
              value={extFormData.interests?.movies || ''}
              onChange={(e) => editInterest('movies', e.target.value)}
            />
          </Field>
        </fieldset>
      </div>

      <style>{`
                .edit-profile-container {
                    max-width: 800px;
                    margin: 20px auto;
                    background-color: #f5f5f5;
                    font-family: Arial, Helvetica, sans-serif;
                    color: #000;
                }
                .edit-header {
                    background-color: #6699cc;
                    padding: 10px 15px;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    border-bottom: 1px solid #000;
                }
                .edit-header h2 {
                    margin: 0;
                    color: #fff;
                    font-size: 16pt;
                }
                .edit-body {
                    padding: 20px;
                }
                .edit-section {
                    margin-bottom: 25px;
                    background: #fff;
                    padding: 15px;
                    border: 1px solid #ccc;
                }
                .edit-section h3 {
                    margin-top: 0;
                    background-color: #6699cc;
                    color: white;
                    padding: 5px;
                    font-size: 12pt;
                }
                .form-group {
                    margin-bottom: 15px;
                    display: flex;
                    flex-direction: column;
                }
                .form-group label {
                    font-weight: bold;
                    margin-bottom: 5px;
                    color: #333;
                    font-size: 10pt;
                }
                input, textarea {
                    padding: 8px;
                    font-family: monospace;
                    border: 1px solid #999;
                    background: #fff;
                    color: #000;
                    font-size: 10pt;
                }
                textarea {
                    height: 80px;
                    resize: vertical;
                }
                button {
                    cursor: pointer;
                    padding: 5px 15px;
                    font-weight: bold;
                    font-size: 10pt;
                    border: 2px solid #000;
                    background: #ccc;
                    color: #000;
                }
                fieldset.edit-section {
                    min-width: 0;
                    margin-left: 0;
                    margin-right: 0;
                }
                fieldset.edit-section:disabled input,
                fieldset.edit-section:disabled textarea,
                fieldset.edit-section:disabled select {
                    background: #eee;
                    color: #777;
                }
                .locked-note {
                    font-size: 9pt;
                    color: #555;
                    margin-bottom: 10px;
                }
                .form-label {
                    font-weight: bold;
                    margin-bottom: 5px;
                    color: #333;
                    font-size: 10pt;
                }
                .media-row {
                    display: flex;
                    gap: 10px;
                    align-items: flex-start;
                }
                .media-row.column {
                    flex-direction: column;
                    align-items: stretch;
                }
                .media-inputs {
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                    flex: 1;
                    min-width: 0;
                }
                .media-preview {
                    border: 1px solid #999;
                    object-fit: cover;
                    background: #eee;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 8pt;
                    color: #777;
                }
                .media-preview.pic {
                    width: 80px;
                    height: 80px;
                    flex-shrink: 0;
                }
                .media-preview.banner {
                    width: 100%;
                    height: 90px;
                }
                .upload-btn {
                    align-self: flex-start;
                    cursor: pointer;
                    padding: 5px 15px;
                    font-weight: bold;
                    font-size: 10pt;
                    border: 2px solid #000;
                    background: #cce5ff;
                }
                .track-row {
                    padding: 8px;
                    background: #e0ffe0;
                    border: 1px solid green;
                    margin-bottom: 5px;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 8px;
                }
                .track-buttons {
                    display: flex;
                    gap: 4px;
                    flex-shrink: 0;
                }
                .track-buttons button {
                    padding: 2px 8px;
                    font-size: 9pt;
                    min-height: 28px;
                }
                .track-buttons .track-remove {
                    background: #ffcccc;
                    color: red;
                    border: 1px solid red;
                }
                .save-btn {
                    background-color: #ff9933;
                    margin-left: 10px;
                }
            `}</style>
    </div>
  );
};

export default EditProfilePage;

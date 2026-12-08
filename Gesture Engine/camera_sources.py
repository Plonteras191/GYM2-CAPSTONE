"""Which cameras the engine offers, and what they are called.

Only cameras that are set up in "Gesture Engine/.env" are offered, so the
camera list on the monitor pages never shows one that cannot work. Each one
can have a name that says which camera it is (for example "Reolink CCTV"),
so staff do not have to remember what "CCTV 2" means.

    CCTV_URL / CCTV_2_URL / CCTV_3_URL   the RTSP address of each CCTV
    CCTV_MAC / CCTV_2_MAC / CCTV_3_MAC   its MAC, to find it when its IP changes
                                         (see camera_finder.py)
    PHONE_CAMERA_URL                     the phone camera app's address
    WEBCAM_ENABLED=false                 hides this computer's webcam
    CCTV_LABEL, CCTV_2_LABEL, CCTV_3_LABEL, WEBCAM_LABEL, PHONE_LABEL
                                         the names shown in the camera list
"""

CCTV_SOURCES = {'cctv': 'CCTV_URL', 'cctv_2': 'CCTV_2_URL', 'cctv_3': 'CCTV_3_URL'}

DEFAULT_LABELS = {
    'cctv': 'CCTV 1',
    'cctv_2': 'CCTV 2',
    'cctv_3': 'CCTV 3',
    'webcam': 'Webcam',
    'phone': 'Phone camera',
}

LABEL_SETTINGS = {
    'cctv': 'CCTV_LABEL',
    'cctv_2': 'CCTV_2_LABEL',
    'cctv_3': 'CCTV_3_LABEL',
    'webcam': 'WEBCAM_LABEL',
    'phone': 'PHONE_LABEL',
}


def _setting(env, name):
    return str(env.get(name, '') or '').strip()


def cctv_urls(env):
    """{'cctv': url, 'cctv_2': url, 'cctv_3': url}; '' when not set up."""
    return {source: _setting(env, setting) for source, setting in CCTV_SOURCES.items()}


def phone_url(env):
    """The phone camera's address, or '' when no phone camera is set up."""
    return _setting(env, 'PHONE_CAMERA_URL')


def webcam_enabled(env):
    return _setting(env, 'WEBCAM_ENABLED').lower() not in ('0', 'false', 'no', 'off')


def available_sources(env):
    """The cameras to offer, in list order: the CCTVs that are set up, the
    webcam (unless turned off) and the phone (when its address is set)."""
    sources = [source for source, url in cctv_urls(env).items() if url]
    if webcam_enabled(env):
        sources.append('webcam')
    if phone_url(env):
        sources.append('phone')
    return sources


def source_labels(env, sources=None):
    """{source: name shown in the camera list} for the offered cameras."""
    return {
        source: _setting(env, LABEL_SETTINGS[source]) or DEFAULT_LABELS[source]
        for source in (available_sources(env) if sources is None else sources)
    }


def starting_source(env, sources=None):
    """The camera to open at startup: CAMERA_SOURCE when it is offered, else the first one."""
    sources = available_sources(env) if sources is None else sources
    wanted = _setting(env, 'CAMERA_SOURCE').lower()
    if wanted in sources:
        return wanted
    return sources[0] if sources else 'webcam'

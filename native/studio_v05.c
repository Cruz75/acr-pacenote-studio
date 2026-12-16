/*
 * studio_v05.dll — All-in-One Native Engine for ACR Pacenote Studio v0.53.0-beta (UE4SS mod)
 * Zero external dependencies (WinSock2 + WinMM + Shell32 + User32 + static /MT CRT):
 *   1. Embedded HTTP + SSE server on 0.0.0.0:47841 (web/, IPC, Profiles, Custom Audio, Universal Voice Packs & Prefs)
 *      Every request passes check_request(): only the editor is served, and other devices need the access code
 *   2. Native Gapless Windows WAV Audio Queue Engine (waveOut):
 *      - Drains consecutive queued clips into ONE contiguous 16-bit mono PCM buffer (0 ms gap between tokens!)
 *      - Supports 8/16/24-bit PCM & 32-bit IEEE float WAV, mono/stereo, automatic resampling when rates differ
 *      - Supports fallback audio refs ("pack:MyPack/Token|custom:Token")
 *   3. Silent frameless desktop window launcher (msedge --app=...) with:
 *      - Custom taskbar/Alt+Tab icon (WM_SETICON from web\favicon.ico)
 *      - Always-on-Top toggle (HWND_TOPMOST) & window opacity (WS_EX_LAYERED) for single-monitor use
 *
 * Exports (Lua 5.4 C ABI compatible, zero Lua linkage):
 *   studio_v05_start(L)       -> starts HTTP/SSE server + Audio worker thread (idempotent), returns 0
 *   studio_v05_open_window(L) -> silently opens frameless Studio window + applies icon, returns 0
 *   studio_v05_rec_start(L)   -> records the default microphone into audio\<name>.wav (name read from ipc\rec_name.txt)
 *   studio_v05_btn_<action>(L) -> returns its argument if the device button of that action was just pressed
 *   studio_v05_rec_stop(L)    -> ends the recording; the WAV appears when ready, or ipc\rec_error.txt says why not
 *
 * Compile with MSVC x64:
 *   cl /nologo /O2 /MT /LD /W3 studio_v05.c ws2_32.lib winmm.lib shell32.lib user32.lib dinput8.lib dxguid.lib /Fe:studio_v05.dll
 */

#define WIN32_LEAN_AND_MEAN
#define _CRT_SECURE_NO_WARNINGS
#define _CRT_RAND_S
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <mmsystem.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#define COBJMACROS
#define DIRECTINPUT_VERSION 0x0800
#include <dinput.h>

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "winmm.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "dinput8.lib")
#pragma comment(lib, "dxguid.lib")

#define STUDIO_VERSION  "0.53.0-beta"
#define STUDIO_PORT     47841
#define MAX_PATH_BUF    1024
#define MAX_AUDIO_QUEUE 128
#define MAX_BATCH_CLIPS 48

static HMODULE g_hModule = NULL;
static volatile LONG g_running = 0;
static volatile LONG g_cmd_seq = 100;
static SOCKET g_listen_sock = INVALID_SOCKET;
static CRITICAL_SECTION g_cmd_cs;

static char g_web_dir[MAX_PATH_BUF];
static char g_local_app[MAX_PATH_BUF];
static char g_studio_dir[MAX_PATH_BUF];
static char g_ipc_dir[MAX_PATH_BUF];
static char g_profiles_dir[MAX_PATH_BUF];
static char g_audio_dir[MAX_PATH_BUF];
static char g_packs_dir[MAX_PATH_BUF];
static char g_lang_dir[MAX_PATH_BUF];   /* translations added by the user */
static char g_stage_file[MAX_PATH_BUF];
static char g_live_file[MAX_PATH_BUF];
static char g_cmd_file[MAX_PATH_BUF];
static char g_audio_cmd_file[MAX_PATH_BUF];
static char g_prefs_file[MAX_PATH_BUF];
static char g_buttons_file[MAX_PATH_BUF];

/* Window state for Always-on-Top & Opacity */
static volatile LONG g_win_topmost = 0;
static volatile LONG g_win_opacity = 100;
static HICON g_icon_big = NULL;
static HICON g_icon_small = NULL;

/* ---------- Audio Queue Engine (WinMM waveOut, Gapless Batch) ---------- */

typedef struct {
    char path[MAX_PATH_BUF];
    float volume;      /* 0.0 .. 2.0 */
    int device_id;     /* -1 = WAVE_MAPPER */
} AudioJob;

static CRITICAL_SECTION g_audio_cs;
static HANDLE g_audio_event = NULL;
static AudioJob g_audio_q[MAX_AUDIO_QUEUE];
static int g_audio_head = 0;
static int g_audio_tail = 0;
static volatile LONG g_audio_stop_flag = 0;
static volatile LONG g_audio_playing = 0;
static volatile LONG g_audio_last_cmd_seq = 0;
static int g_default_device_id = -1;
static float g_default_volume = 1.0f;

static void ensure_dir_a(const char *path) { CreateDirectoryA(path, NULL); }

static void init_paths(void) {
    char dll_path[MAX_PATH_BUF] = {0};
    GetModuleFileNameA(g_hModule, dll_path, sizeof(dll_path) - 1);
    char *p = strrchr(dll_path, '\\'); if (p) *p = '\0';
    p = strrchr(dll_path, '\\'); if (p) *p = '\0';
    _snprintf(g_web_dir, sizeof(g_web_dir) - 1, "%s\\web", dll_path);

    char local_app[MAX_PATH_BUF] = {0};
    if (!GetEnvironmentVariableA("LOCALAPPDATA", local_app, sizeof(local_app) - 1)) strcpy(local_app, ".");
    strcpy(g_local_app, local_app);
    /* Same folder for every version, so an update finds everything. NEVER put a version number here. */
    _snprintf(g_studio_dir, sizeof(g_studio_dir) - 1, "%s\\PacenoteStudio", local_app);
    _snprintf(g_ipc_dir, sizeof(g_ipc_dir) - 1, "%s\\ipc", g_studio_dir);
    _snprintf(g_profiles_dir, sizeof(g_profiles_dir) - 1, "%s\\profiles", g_studio_dir);
    _snprintf(g_audio_dir, sizeof(g_audio_dir) - 1, "%s\\audio", g_studio_dir);
    _snprintf(g_packs_dir, sizeof(g_packs_dir) - 1, "%s\\voicepacks", g_studio_dir);
    _snprintf(g_lang_dir, sizeof(g_lang_dir) - 1, "%s\\lang", g_studio_dir);
    _snprintf(g_stage_file, sizeof(g_stage_file) - 1, "%s\\stage.json", g_ipc_dir);
    _snprintf(g_live_file, sizeof(g_live_file) - 1, "%s\\live.json", g_ipc_dir);
    _snprintf(g_cmd_file, sizeof(g_cmd_file) - 1, "%s\\cmd.json", g_ipc_dir);
    _snprintf(g_audio_cmd_file, sizeof(g_audio_cmd_file) - 1, "%s\\audio_play.json", g_ipc_dir);
    _snprintf(g_prefs_file, sizeof(g_prefs_file) - 1, "%s\\ui_prefs.json", g_studio_dir);
    _snprintf(g_buttons_file, sizeof(g_buttons_file) - 1, "%s\\buttons.json", g_studio_dir);
}

static char *read_entire_file(const char *path, size_t *out_len) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long sz = ftell(f);
    if (sz < 0 || sz > 32 * 1024 * 1024) { fclose(f); return NULL; }
    fseek(f, 0, SEEK_SET);
    char *buf = (char *)malloc((size_t)sz + 1);
    if (!buf) { fclose(f); return NULL; }
    size_t rd = fread(buf, 1, (size_t)sz, f);
    fclose(f);
    buf[rd] = '\0';
    if (out_len) *out_len = rd;
    return buf;
}

static int write_entire_file(const char *path, const char *data, size_t len) {
    char tmp[MAX_PATH_BUF];
    _snprintf(tmp, sizeof(tmp) - 1, "%s.tmp", path);
    FILE *f = fopen(tmp, "wb");
    if (f) {
        size_t wr = fwrite(data, 1, len, f);
        fclose(f);
        if (wr == len) {
            MoveFileExA(tmp, path, MOVEFILE_REPLACE_EXISTING);
            return 1;
        }
        DeleteFileA(tmp);
    }
    FILE *f2 = fopen(path, "wb");
    if (!f2) return 0;
    size_t wr2 = fwrite(data, 1, len, f2);
    fclose(f2);
    return wr2 == len;
}

/* ---------- Data of the versions that had a folder each (up to 0.43.0) ----------
 * Runs once, at the first start in the new folder: copies what is missing, never overwrites, never touches
 * the old folders. migrated.json is written only when everything was copied: until then it is tried again.
 * active_profiles.json and bookmarks.json are merged stage by stage in studio_core_v05.lua. */

static const char *OLD_DATA[] = { "ACRPacenoteStudioV043", "ACRPacenoteStudioV042", "ACRPacenoteStudioV041", "ACRPacenoteStudioV04" };
#define OLD_DATA_N 4

static int path_exists(const char *path) { return GetFileAttributesA(path) != INVALID_FILE_ATTRIBUTES; }

typedef struct { WIN32_FIND_DATAA fd; HANDLE h; int first; } DirScan;

static void scan_open(DirScan *s, const char *dir, const char *mask) {
    char pat[MAX_PATH_BUF];
    _snprintf(pat, sizeof(pat) - 1, "%s\\%s", dir, mask); pat[sizeof(pat) - 1] = '\0';
    s->h = FindFirstFileA(pat, &s->fd);
    s->first = 1;
}

/* Next entry, skipping ".", ".." and links; 0 (and closed) at the end */
static int scan_next(DirScan *s) {
    if (s->h == INVALID_HANDLE_VALUE) return 0;
    for (;;) {
        if (!s->first && !FindNextFileA(s->h, &s->fd)) { FindClose(s->h); s->h = INVALID_HANDLE_VALUE; return 0; }
        s->first = 0;
        if (strcmp(s->fd.cFileName, ".") == 0 || strcmp(s->fd.cFileName, "..") == 0) continue;
        if (s->fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) continue;
        return 1;
    }
}

static int scan_is_dir(const DirScan *s) { return (s->fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0; }

static int dir_has(const char *dir, const char *mask, int want_dir) {
    DirScan s; int found = 0;
    scan_open(&s, dir, mask);
    while (scan_next(&s)) if (scan_is_dir(&s) == want_dir) found = 1;
    return found;
}

/* Only for our own temporary folders */
static void delete_tree(const char *dir) {
    DirScan s; char p[MAX_PATH_BUF];
    scan_open(&s, dir, "*");
    while (scan_next(&s)) {
        _snprintf(p, sizeof(p) - 1, "%s\\%s", dir, s.fd.cFileName); p[sizeof(p) - 1] = '\0';
        if (scan_is_dir(&s)) delete_tree(p);
        else { SetFileAttributesA(p, FILE_ATTRIBUTE_NORMAL); DeleteFileA(p); }
    }
    RemoveDirectoryA(dir);
}

/* The final name appears only when the copy is complete. Returns the number of failures. */
static int copy_if_missing(const char *src, const char *dst) {
    char tmp[MAX_PATH_BUF];
    if (!path_exists(src) || path_exists(dst)) return 0;
    _snprintf(tmp, sizeof(tmp) - 1, "%s.part", dst); tmp[sizeof(tmp) - 1] = '\0';
    if (CopyFileA(src, tmp, FALSE) && MoveFileExA(tmp, dst, 0)) return 0;
    DeleteFileA(tmp);
    return 1;
}

static int copy_files_if_missing(const char *src, const char *dst, const char *mask) {
    DirScan s; char a[MAX_PATH_BUF], b[MAX_PATH_BUF]; int bad = 0;
    scan_open(&s, src, mask);
    while (scan_next(&s)) {
        if (scan_is_dir(&s)) continue;
        _snprintf(a, sizeof(a) - 1, "%s\\%s", src, s.fd.cFileName); a[sizeof(a) - 1] = '\0';
        _snprintf(b, sizeof(b) - 1, "%s\\%s", dst, s.fd.cFileName); b[sizeof(b) - 1] = '\0';
        bad += copy_if_missing(a, b);
    }
    return bad;
}

static int copy_tree(const char *src, const char *dst) {
    DirScan s; char a[MAX_PATH_BUF], b[MAX_PATH_BUF]; int bad = 0;
    if (!CreateDirectoryA(dst, NULL) && GetLastError() != ERROR_ALREADY_EXISTS) return 1;
    scan_open(&s, src, "*");
    while (scan_next(&s)) {
        if (strcmp(s.fd.cFileName, "LOCK") == 0) continue;   /* LevelDB makes it again */
        _snprintf(a, sizeof(a) - 1, "%s\\%s", src, s.fd.cFileName); a[sizeof(a) - 1] = '\0';
        _snprintf(b, sizeof(b) - 1, "%s\\%s", dst, s.fd.cFileName); b[sizeof(b) - 1] = '\0';
        if (scan_is_dir(&s)) bad += copy_tree(a, b);
        else if (!CopyFileA(a, b, FALSE)) bad++;
    }
    return bad;
}

/* Something made by the user, not only the folders and settings a version creates by itself */
static int has_user_data(const char *old) {
    char p[MAX_PATH_BUF]; int found;
    _snprintf(p, sizeof(p) - 1, "%s\\profiles", old);   if (dir_has(p, "*.json", 0)) return 1;
    _snprintf(p, sizeof(p) - 1, "%s\\audio", old);      if (dir_has(p, "*.wav", 0)) return 1;
    _snprintf(p, sizeof(p) - 1, "%s\\voicepacks", old); if (dir_has(p, "*", 1)) return 1;
    _snprintf(p, sizeof(p) - 1, "%s\\bookmarks.json", old);
    char *bm = read_entire_file(p, NULL);
    found = bm && strstr(bm, "\"id\"") != NULL;
    free(bm);
    return found;
}

/* Editor settings and the original audio kept by the leveller: the rest of the Edge profile is ~1 GB of cache */
static int copy_editor_storage(const char *old) {
    char from[MAX_PATH_BUF], to[MAX_PATH_BUF], tmp[MAX_PATH_BUF], a[MAX_PATH_BUF], b[MAX_PATH_BUF];
    int bad = 0;
    _snprintf(from, sizeof(from) - 1, "%s\\edge-profile\\Default", old); from[sizeof(from) - 1] = '\0';
    _snprintf(to, sizeof(to) - 1, "%s\\edge-profile", g_studio_dir); to[sizeof(to) - 1] = '\0';
    if (!path_exists(from) || path_exists(to)) return 0;
    _snprintf(tmp, sizeof(tmp) - 1, "%s\\edge-profile.part", g_studio_dir); tmp[sizeof(tmp) - 1] = '\0';
    delete_tree(tmp);
    ensure_dir_a(tmp);
    _snprintf(b, sizeof(b) - 1, "%s\\Default", tmp); ensure_dir_a(b);
    _snprintf(a, sizeof(a) - 1, "%s\\Local Storage", from);
    _snprintf(b, sizeof(b) - 1, "%s\\Default\\Local Storage", tmp);
    if (path_exists(a)) bad += copy_tree(a, b);
    _snprintf(b, sizeof(b) - 1, "%s\\Default\\IndexedDB", tmp); ensure_dir_a(b);

    DirScan s; char db[MAX_PATH_BUF], mask[64];
    _snprintf(db, sizeof(db) - 1, "%s\\IndexedDB", from); db[sizeof(db) - 1] = '\0';
    _snprintf(mask, sizeof(mask) - 1, "http_127.0.0.1_%d.*", STUDIO_PORT); mask[sizeof(mask) - 1] = '\0';
    scan_open(&s, db, mask);
    while (scan_next(&s)) {
        if (!scan_is_dir(&s)) continue;
        _snprintf(a, sizeof(a) - 1, "%s\\%s", db, s.fd.cFileName); a[sizeof(a) - 1] = '\0';
        _snprintf(b, sizeof(b) - 1, "%s\\Default\\IndexedDB\\%s", tmp, s.fd.cFileName); b[sizeof(b) - 1] = '\0';
        bad += copy_tree(a, b);
    }
    /* All or nothing: half a database is worse than none */
    if (!bad && MoveFileExA(tmp, to, 0)) return 0;
    delete_tree(tmp);
    return bad ? bad : 1;
}

static void migrate_old_data(void) {
    char mark[MAX_PATH_BUF], old[MAX_PATH_BUF], a[MAX_PATH_BUF], b[MAX_PATH_BUF], tmp[MAX_PATH_BUF];
    int bad = 0, settings = -1;
    _snprintf(mark, sizeof(mark) - 1, "%s\\migrated.json", g_studio_dir); mark[sizeof(mark) - 1] = '\0';
    if (path_exists(mark)) return;

    for (int i = 0; i < OLD_DATA_N; i++) {   /* newest first: at the same name it wins */
        _snprintf(old, sizeof(old) - 1, "%s\\%s", g_local_app, OLD_DATA[i]); old[sizeof(old) - 1] = '\0';
        if (!path_exists(old)) continue;
        if (has_user_data(old)) {
            if (settings < 0 || settings >= OLD_DATA_N) settings = i;
        } else if (settings < 0) {
            settings = i + OLD_DATA_N;       /* only settings: good if no other version has more */
        }
        _snprintf(a, sizeof(a) - 1, "%s\\profiles", old); bad += copy_files_if_missing(a, g_profiles_dir, "*.json");
        _snprintf(a, sizeof(a) - 1, "%s\\audio", old);    bad += copy_files_if_missing(a, g_audio_dir, "*.wav");
        _snprintf(a, sizeof(a) - 1, "%s\\lang", old);     bad += copy_files_if_missing(a, g_lang_dir, "*.json");

        /* Whole packs: files of two versions (levelled and not) must not mix */
        DirScan s; char packs[MAX_PATH_BUF];
        _snprintf(packs, sizeof(packs) - 1, "%s\\voicepacks", old); packs[sizeof(packs) - 1] = '\0';
        scan_open(&s, packs, "*");
        while (scan_next(&s)) {
            if (!scan_is_dir(&s)) continue;
            _snprintf(a, sizeof(a) - 1, "%s\\%s", packs, s.fd.cFileName); a[sizeof(a) - 1] = '\0';
            _snprintf(b, sizeof(b) - 1, "%s\\%s", g_packs_dir, s.fd.cFileName); b[sizeof(b) - 1] = '\0';
            if (path_exists(b)) continue;
            _snprintf(tmp, sizeof(tmp) - 1, "%s\\voicepack.part", g_studio_dir); tmp[sizeof(tmp) - 1] = '\0';
            delete_tree(tmp);
            if (copy_tree(a, tmp) || !MoveFileExA(tmp, b, 0)) { delete_tree(tmp); bad++; }
        }
    }
    if (settings >= 0) {
        _snprintf(old, sizeof(old) - 1, "%s\\%s", g_local_app, OLD_DATA[settings % OLD_DATA_N]); old[sizeof(old) - 1] = '\0';
        _snprintf(a, sizeof(a) - 1, "%s\\ui_prefs.json", old); a[sizeof(a) - 1] = '\0';
        bad += copy_if_missing(a, g_prefs_file);
        bad += copy_editor_storage(old);
    }
    if (!bad) {
        char js[256];
        _snprintf(js, sizeof(js) - 1, "{\"by\":\"%s\",\"settings_from\":\"%s\"}\n", STUDIO_VERSION,
                  settings >= 0 ? OLD_DATA[settings % OLD_DATA_N] : "");
        js[sizeof(js) - 1] = '\0';
        write_entire_file(mark, js, strlen(js));
    }
}

/* Once per game session, before the server starts. Not in DllMain: too much work for the loader lock. */
static void lan_code_load(void);

static void prepare_data_dir(void) {
    static volatile LONG done = 0;
    if (InterlockedCompareExchange(&done, 1, 0) != 0) return;
    ensure_dir_a(g_studio_dir);
    ensure_dir_a(g_ipc_dir);
    ensure_dir_a(g_profiles_dir);
    ensure_dir_a(g_audio_dir);
    ensure_dir_a(g_packs_dir);
    ensure_dir_a(g_lang_dir);
    migrate_old_data();
    lan_code_load();
    /* Clear stale IPC command files from previous game sessions */
    DeleteFileA(g_cmd_file);
    DeleteFileA(g_audio_cmd_file);
}

static void sanitize_id(const char *in, char *out, size_t out_sz) {
    size_t j = 0;
    for (size_t i = 0; in && in[i] && j + 1 < out_sz; i++) {
        char c = in[i];
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
            (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.') {
            if (c == '.' && in[i + 1] == '.') continue;
            out[j++] = c;
        } else {
            out[j++] = '_';
        }
    }
    out[j] = '\0';
}

/* Resolve single audio ref ("custom:<id>", "pack:<pack>/<token>", or raw "<id>") */
static int resolve_single_ref(const char *ref, char *out_path, size_t out_sz) {
    if (!ref || !ref[0]) return 0;
    if (strncmp(ref, "pack:", 5) == 0) {
        const char *rest = ref + 5;
        const char *slash = strchr(rest, '/');
        if (!slash) return 0;
        char pack[128] = {0}, tok[160] = {0}, spack[128], stok[160];
        size_t plen = (size_t)(slash - rest);
        if (plen >= sizeof(pack)) plen = sizeof(pack) - 1;
        memcpy(pack, rest, plen);
        strncpy(tok, slash + 1, sizeof(tok) - 1);
        sanitize_id(pack, spack, sizeof(spack));
        sanitize_id(tok, stok, sizeof(stok));
        if (!spack[0] || !stok[0]) return 0;
        _snprintf(out_path, out_sz - 1, "%s\\%s\\%s.wav", g_packs_dir, spack, stok);
        return GetFileAttributesA(out_path) != INVALID_FILE_ATTRIBUTES;
    }
    const char *id = (strncmp(ref, "custom:", 7) == 0) ? (ref + 7) : ref;
    char sid[256];
    sanitize_id(id, sid, sizeof(sid));
    if (!sid[0]) return 0;
    _snprintf(out_path, out_sz - 1, "%s\\%s.wav", g_audio_dir, sid);
    return GetFileAttributesA(out_path) != INVALID_FILE_ATTRIBUTES;
}

/* Resolve ref with optional '|' fallback chain (e.g. "pack:MyPack/Albero|custom:Albero") */
static int resolve_audio_ref(const char *ref, char *out_path, size_t out_sz) {
    if (!ref || !ref[0]) return 0;
    const char *p = ref;
    while (*p) {
        const char *bar = strchr(p, '|');
        char part[256] = {0};
        size_t len = bar ? (size_t)(bar - p) : strlen(p);
        if (len >= sizeof(part)) len = sizeof(part) - 1;
        memcpy(part, p, len);
        if (resolve_single_ref(part, out_path, out_sz)) return 1;
        if (!bar) break;
        p = bar + 1;
    }
    return 0;
}

/* ---------- Win32 Window Control (Taskbar Icon, Always-on-Top, Opacity) ---------- */

typedef struct {
    HWND found;
} FindWinCtx;

static BOOL CALLBACK enum_studio_win_cb(HWND hwnd, LPARAM lp) {
    if (!IsWindowVisible(hwnd)) return TRUE;
    char cls[64] = {0};
    GetClassNameA(hwnd, cls, sizeof(cls) - 1);
    /* Match ONLY Chromium/Edge app windows (never Adobe Acrobat, Explorer, etc.) */
    if (strncmp(cls, "Chrome_WidgetWin_", 17) != 0) return TRUE;
    char title[256] = {0};
    GetWindowTextA(hwnd, title, sizeof(title) - 1);
    if (strncmp(title, "ACR Pacenote Studio v0.5", 24) == 0) {
        FindWinCtx *ctx = (FindWinCtx *)lp;
        ctx->found = hwnd;
        return FALSE;
    }
    return TRUE;
}

static HWND find_studio_window(void) {
    FindWinCtx ctx;
    ctx.found = NULL;
    EnumWindows(enum_studio_win_cb, (LPARAM)&ctx);
    return ctx.found;
}

static void apply_studio_window_icon(HWND hwnd) {
    if (!hwnd) return;
    char ico_path[MAX_PATH_BUF];
    _snprintf(ico_path, sizeof(ico_path) - 1, "%s\\favicon.ico", g_web_dir);
    if (GetFileAttributesA(ico_path) == INVALID_FILE_ATTRIBUTES) return;

    if (!g_icon_big) {
        g_icon_big = (HICON)LoadImageA(NULL, ico_path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE);
    }
    if (!g_icon_small) {
        g_icon_small = (HICON)LoadImageA(NULL, ico_path, IMAGE_ICON, 16, 16, LR_LOADFROMFILE);
    }
    if (g_icon_big) {
        SendMessageTimeoutA(hwnd, WM_SETICON, ICON_BIG, (LPARAM)g_icon_big, SMTO_ABORTIFHUNG, 150, NULL);
    }
    if (g_icon_small) {
        SendMessageTimeoutA(hwnd, WM_SETICON, ICON_SMALL, (LPARAM)g_icon_small, SMTO_ABORTIFHUNG, 150, NULL);
    }
}

static int apply_studio_window_style(int topmost, int opacity, int set_icon) {
    if (opacity < 45) opacity = 45;
    if (opacity > 100) opacity = 100;
    InterlockedExchange(&g_win_topmost, topmost ? 1 : 0);
    InterlockedExchange(&g_win_opacity, opacity);

    HWND hwnd = find_studio_window();
    if (!hwnd) return 0;

    SetWindowPos(hwnd, topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
                 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);

    LONG_PTR ex = GetWindowLongPtrA(hwnd, GWL_EXSTYLE);
    if (opacity < 100) {
        if (!(ex & WS_EX_LAYERED)) {
            SetWindowLongPtrA(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED);
        }
        BYTE alpha = (BYTE)((opacity * 255) / 100);
        SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
    } else if (ex & WS_EX_LAYERED) {
        SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
        SetWindowLongPtrA(hwnd, GWL_EXSTYLE, ex & ~WS_EX_LAYERED);
    }

    if (set_icon) apply_studio_window_icon(hwnd);
    return 1;
}

static DWORD WINAPI window_icon_watcher_thread(LPVOID unused) {
    (void)unused;
    for (int i = 0; i < 40 && g_running; i++) {
        HWND hwnd = find_studio_window();
        if (hwnd) {
            apply_studio_window_icon(hwnd);
            if (g_win_topmost || g_win_opacity < 100) {
                apply_studio_window_style((int)g_win_topmost, (int)g_win_opacity, 1);
            }
            /* Re-apply once more after Edge finishes page title/icon paint */
            Sleep(600);
            apply_studio_window_icon(hwnd);
            break;
        }
        Sleep(200);
    }
    return 0;
}

/* ---------- Gapless WAV Decoder & Batch Player ---------- */

static void audio_clear_queue(void) {
    EnterCriticalSection(&g_audio_cs);
    g_audio_head = g_audio_tail = 0;
    InterlockedExchange(&g_audio_stop_flag, 1);
    LeaveCriticalSection(&g_audio_cs);
    if (g_audio_event) SetEvent(g_audio_event);
}

static void audio_enqueue_path(const char *path, float vol, int dev_id) {
    EnterCriticalSection(&g_audio_cs);
    int next = (g_audio_tail + 1) % MAX_AUDIO_QUEUE;
    if (next != g_audio_head) {
        strncpy(g_audio_q[g_audio_tail].path, path, MAX_PATH_BUF - 1);
        g_audio_q[g_audio_tail].path[MAX_PATH_BUF - 1] = '\0';
        g_audio_q[g_audio_tail].volume = vol;
        g_audio_q[g_audio_tail].device_id = dev_id;
        g_audio_tail = next;
    }
    LeaveCriticalSection(&g_audio_cs);
    if (g_audio_event) SetEvent(g_audio_event);
}

/* Decode any standard WAV (8/16/24-bit PCM or 32-bit IEEE Float, mono/stereo) into mono int16 samples */
static short *decode_wav_to_mono16(const char *path, DWORD *out_samples, DWORD *out_sr, float vol) {
    size_t flen = 0;
    char *raw = read_entire_file(path, &flen);
    if (!raw || flen < 44) { free(raw); return NULL; }
    if (memcmp(raw, "RIFF", 4) != 0 || memcmp(raw + 8, "WAVE", 4) != 0) { free(raw); return NULL; }

    WORD fmt_tag = 0, channels = 0, bits = 0;
    DWORD sr = 0;
    const unsigned char *pcm = NULL;
    DWORD pcm_size = 0;

    size_t pos = 12;
    while (pos + 8 <= flen) {
        const char *cid = raw + pos;
        DWORD csz = *(const DWORD *)(raw + pos + 4);
        pos += 8;
        if (pos + csz > flen) break;
        if (memcmp(cid, "fmt ", 4) == 0 && csz >= 16) {
            fmt_tag  = *(const WORD *)(raw + pos + 0);
            channels = *(const WORD *)(raw + pos + 2);
            sr       = *(const DWORD *)(raw + pos + 4);
            bits     = *(const WORD *)(raw + pos + 14);
            /* Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE) subformat check */
            if (fmt_tag == 0xFFFE && csz >= 40) {
                fmt_tag = *(const WORD *)(raw + pos + 24);
            }
        } else if (memcmp(cid, "data", 4) == 0) {
            pcm = (const unsigned char *)(raw + pos);
            pcm_size = csz;
        }
        pos += csz + (csz & 1);
    }

    if (!pcm || pcm_size == 0 || channels == 0 || channels > 8 || sr < 8000 || sr > 192000) {
        free(raw);
        return NULL;
    }

    DWORD bytes_per_sample = bits / 8;
    if (bytes_per_sample == 0) { free(raw); return NULL; }
    DWORD frame_bytes = bytes_per_sample * channels;
    DWORD num_frames = pcm_size / frame_bytes;
    if (num_frames == 0) { free(raw); return NULL; }

    short *mono = (short *)malloc((size_t)num_frames * sizeof(short));
    if (!mono) { free(raw); return NULL; }

    if (vol < 0.0f) vol = 0.0f;
    if (vol > 2.5f) vol = 2.5f;

    if (fmt_tag == 1 && bits == 16 && channels == 1 && vol >= 0.99f && vol <= 1.01f) {
        /* Ultra-fast zero-conversion path for native 16-bit mono WAV at 100% volume */
        memcpy(mono, pcm, (size_t)num_frames * sizeof(short));
    } else if (fmt_tag == 1 && bits == 16) {
        const short *s16 = (const short *)pcm;
        for (DWORD i = 0; i < num_frames; i++) {
            float acc = 0.0f;
            for (WORD c = 0; c < channels; c++) acc += (float)s16[i * channels + c];
            int v = (int)((acc / (float)channels) * vol);
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            mono[i] = (short)v;
        }
    } else if (fmt_tag == 1 && bits == 8) {
        for (DWORD i = 0; i < num_frames; i++) {
            float acc = 0.0f;
            for (WORD c = 0; c < channels; c++) acc += ((float)pcm[i * channels + c] - 128.0f) * 256.0f;
            int v = (int)((acc / (float)channels) * vol);
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            mono[i] = (short)v;
        }
    } else if (fmt_tag == 1 && bits == 24) {
        for (DWORD i = 0; i < num_frames; i++) {
            float acc = 0.0f;
            for (WORD c = 0; c < channels; c++) {
                const unsigned char *b = pcm + (i * channels + c) * 3;
                int s24 = (int)((b[0]) | (b[1] << 8) | ((signed char)b[2] << 16));
                acc += (float)(s24 >> 8);
            }
            int v = (int)((acc / (float)channels) * vol);
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            mono[i] = (short)v;
        }
    } else if (fmt_tag == 3 && bits == 32) {
        const float *f32 = (const float *)pcm;
        for (DWORD i = 0; i < num_frames; i++) {
            float acc = 0.0f;
            for (WORD c = 0; c < channels; c++) acc += f32[i * channels + c];
            int v = (int)((acc / (float)channels) * 32767.0f * vol);
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            mono[i] = (short)v;
        }
    } else {
        free(mono);
        free(raw);
        return NULL;
    }

    free(raw);
    *out_samples = num_frames;
    *out_sr = sr;
    return mono;
}

/* Linear resample mono int16 from src_sr to dst_sr (only runs if mixed sample rates in same batch) */
static short *resample_mono16(const short *src, DWORD src_n, DWORD src_sr, DWORD dst_sr, DWORD *out_n) {
    if (src_sr == dst_sr || src_n == 0) {
        short *cp = (short *)malloc((size_t)src_n * sizeof(short));
        if (cp) memcpy(cp, src, (size_t)src_n * sizeof(short));
        *out_n = src_n;
        return cp;
    }
    DWORD dst_n = (DWORD)(((unsigned long long)src_n * dst_sr) / src_sr);
    if (dst_n == 0) dst_n = 1;
    short *dst = (short *)malloc((size_t)dst_n * sizeof(short));
    if (!dst) { *out_n = 0; return NULL; }
    double ratio = (double)src_sr / (double)dst_sr;
    for (DWORD i = 0; i < dst_n; i++) {
        double pos = i * ratio;
        DWORD idx = (DWORD)pos;
        double frac = pos - idx;
        if (idx + 1 < src_n) {
            double s = src[idx] * (1.0 - frac) + src[idx + 1] * frac;
            int v = (int)s;
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            dst[i] = (short)v;
        } else {
            dst[i] = src[src_n - 1];
        }
    }
    *out_n = dst_n;
    return dst;
}

/* Play a batch of 1..N WAV files seamlessly as ONE single gapless waveOut buffer (0 ms gap!) */
static void play_wav_batch_gapless(const AudioJob *jobs, int count) {
    if (count <= 0) return;

    DWORD target_sr = 0;
    int dev_id = jobs[0].device_id;

    short *combined = NULL;
    size_t combined_len = 0;
    size_t combined_cap = 0;

    for (int i = 0; i < count; i++) {
        if (g_audio_stop_flag || !g_running) { free(combined); return; }
        DWORD nsamp = 0, sr = 0;
        short *clip = decode_wav_to_mono16(jobs[i].path, &nsamp, &sr, jobs[i].volume);
        if (!clip || nsamp == 0) { free(clip); continue; }

        if (target_sr == 0) target_sr = sr;
        if (sr != target_sr) {
            DWORD rlen = 0;
            short *res = resample_mono16(clip, nsamp, sr, target_sr, &rlen);
            free(clip);
            clip = res;
            nsamp = rlen;
            if (!clip || nsamp == 0) { free(clip); continue; }
        }

        /* Tiny 2ms de-click ramp at clip edges to guarantee silky-smooth 0ms joins */
        DWORD ramp = target_sr / 500;
        if (ramp > nsamp / 4) ramp = nsamp / 4;
        for (DWORD r = 0; r < ramp; r++) {
            float g = (float)r / (float)ramp;
            clip[r] = (short)(clip[r] * g);
            clip[nsamp - 1 - r] = (short)(clip[nsamp - 1 - r] * g);
        }

        if (combined_len + nsamp > combined_cap) {
            size_t ncap = (combined_len + nsamp) * 2;
            if (ncap < 65536) ncap = 65536;
            short *nb = (short *)realloc(combined, ncap * sizeof(short));
            if (!nb) { free(clip); break; }
            combined = nb;
            combined_cap = ncap;
        }
        memcpy(combined + combined_len, clip, (size_t)nsamp * sizeof(short));
        combined_len += nsamp;
        free(clip);
    }

    if (!combined || combined_len == 0 || target_sr == 0) { free(combined); return; }

    WAVEFORMATEX wfx;
    memset(&wfx, 0, sizeof(wfx));
    wfx.wFormatTag      = WAVE_FORMAT_PCM;
    wfx.nChannels       = 1;
    wfx.nSamplesPerSec  = target_sr;
    wfx.wBitsPerSample  = 16;
    wfx.nBlockAlign     = 2;
    wfx.nAvgBytesPerSec = target_sr * 2;

    UINT uDev = (dev_id >= 0) ? (UINT)dev_id : WAVE_MAPPER;
    HWAVEOUT hwo = NULL;
    if (waveOutOpen(&hwo, uDev, &wfx, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR) {
        if (uDev != WAVE_MAPPER) {
            if (waveOutOpen(&hwo, WAVE_MAPPER, &wfx, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR) {
                free(combined);
                return;
            }
        } else {
            free(combined);
            return;
        }
    }

    WAVEHDR hdr;
    memset(&hdr, 0, sizeof(hdr));
    hdr.lpData = (LPSTR)combined;
    hdr.dwBufferLength = (DWORD)(combined_len * sizeof(short));
    if (waveOutPrepareHeader(hwo, &hdr, sizeof(hdr)) == MMSYSERR_NOERROR) {
        InterlockedExchange(&g_audio_playing, 1);
        waveOutWrite(hwo, &hdr, sizeof(hdr));
        while (!(hdr.dwFlags & WHDR_DONE) && g_running && !g_audio_stop_flag) {
            Sleep(8);
        }
        if (g_audio_stop_flag || !g_running) {
            waveOutReset(hwo);
        }
        waveOutUnprepareHeader(hwo, &hdr, sizeof(hdr));
        InterlockedExchange(&g_audio_playing, 0);
    }
    waveOutClose(hwo);
    free(combined);
}

/* Parse ipc/audio_play.json written by Lua mod (for in-race Hybrid & 100% Custom playback!) */
static void poll_lua_audio_cmd(void) {
    size_t len = 0;
    char *raw = read_entire_file(g_audio_cmd_file, &len);
    if (!raw || len < 4) { free(raw); return; }

    const char *sp = strstr(raw, "\"seq\"");
    if (!sp) { free(raw); return; }
    sp = strchr(sp, ':');
    if (!sp) { free(raw); return; }
    LONG seq = atol(sp + 1);
    if (seq == g_audio_last_cmd_seq) { free(raw); return; }
    g_audio_last_cmd_seq = seq;

    int interrupt = (strstr(raw, "\"interrupt\":true") != NULL);
    float vol = g_default_volume;
    const char *vp = strstr(raw, "\"volume\"");
    if (vp) { vp = strchr(vp, ':'); if (vp) vol = (float)atof(vp + 1); }
    int dev = g_default_device_id;
    const char *dp = strstr(raw, "\"deviceId\"");
    if (dp) { dp = strchr(dp, ':'); if (dp) dev = atoi(dp + 1); }

    if (interrupt) audio_clear_queue();
    if (strstr(raw, "\"stop\":true")) { audio_clear_queue(); free(raw); return; }

    /* Parse "clips":["pack:MiaVoce/Left4","pack:MiaVoce/Albero|custom:Albero",...] */
    const char *cp = strstr(raw, "\"clips\"");
    if (cp) {
        cp = strchr(cp, '[');
        if (cp) {
            cp++;
            while (*cp && *cp != ']') {
                const char *q1 = strchr(cp, '"');
                if (!q1) break;
                const char *q2 = strchr(q1 + 1, '"');
                if (!q2) break;
                char ref[320] = {0};
                size_t rlen = (size_t)(q2 - (q1 + 1));
                if (rlen >= sizeof(ref)) rlen = sizeof(ref) - 1;
                memcpy(ref, q1 + 1, rlen);
                char resolved[MAX_PATH_BUF];
                if (resolve_audio_ref(ref, resolved, sizeof(resolved))) {
                    audio_enqueue_path(resolved, vol, dev);
                }
                cp = q2 + 1;
            }
        }
    }
    free(raw);
}

static DWORD WINAPI audio_worker_thread(LPVOID unused) {
    (void)unused;
    while (g_running) {
        poll_lua_audio_cmd();

        AudioJob batch[MAX_BATCH_CLIPS];
        int nbatch = 0;

        EnterCriticalSection(&g_audio_cs);
        if (g_audio_head != g_audio_tail) {
            int first_dev = g_audio_q[g_audio_head].device_id;
            while (g_audio_head != g_audio_tail && nbatch < MAX_BATCH_CLIPS) {
                if (g_audio_q[g_audio_head].device_id != first_dev) break;
                batch[nbatch++] = g_audio_q[g_audio_head];
                g_audio_head = (g_audio_head + 1) % MAX_AUDIO_QUEUE;
            }
            InterlockedExchange(&g_audio_stop_flag, 0);
        }
        LeaveCriticalSection(&g_audio_cs);

        if (nbatch > 0) {
            play_wav_batch_gapless(batch, nbatch);
        } else {
            WaitForSingleObject(g_audio_event, 20);
        }
    }
    return 0;
}

/* ---------- Microphone Recorder (voice notes on bookmarks, works with the editor closed) ---------- */

#define REC_RATE     22050
#define REC_MAX_SEC  20
#define REC_BUFS     8
#define REC_BUF_SMP  (REC_RATE / 20)   /* 50 ms */

static volatile LONG g_rec_active = 0;
static volatile LONG g_rec_stop = 0;

static int extract_json_str(const char *json, const char *key, char *out, size_t out_sz);

static int rec_device_name(UINT i, char *out, int out_sz) {
    WAVEINCAPSW caps;
    if (waveInGetDevCapsW(i, &caps, sizeof(caps)) != MMSYSERR_NOERROR) return 0;
    return WideCharToMultiByte(CP_UTF8, 0, caps.szPname, -1, out, out_sz, NULL, NULL) > 0;
}

/* Microphone chosen in the editor ("rec_device" in ui_prefs.json). By name: the numbers change when a device is plugged in.
   Returns 0 when the chosen one is missing; no choice = Windows default */
static int rec_pick_device(UINT *dev) {
    *dev = WAVE_MAPPER;
    char want[256] = {0}, name[256];
    char *raw = read_entire_file(g_prefs_file, NULL);
    if (raw) extract_json_str(raw, "rec_device", want, sizeof(want));
    free(raw);
    if (!want[0]) return 1;
    for (UINT i = 0; i < waveInGetNumDevs(); i++) {
        if (rec_device_name(i, name, sizeof(name)) && strcmp(name, want) == 0) { *dev = i; return 1; }
    }
    return 0;
}

static void rec_fail(const char *msg) {
    char fp[MAX_PATH_BUF];
    _snprintf(fp, sizeof(fp) - 1, "%s\\rec_error.txt", g_ipc_dir);
    write_entire_file(fp, msg, strlen(msg));
}

/* Writes mono 16-bit samples as WAV, raising a quiet voice (peak to ~90%, at most x8) */
static int rec_save_wav(const char *path, short *pcm, size_t n, int peak) {
    float gain = 29500.0f / (float)peak;
    if (gain > 8.0f) gain = 8.0f;
    for (size_t i = 0; i < n; i++) pcm[i] = (short)(pcm[i] * gain);

    DWORD bytes = (DWORD)(n * sizeof(short));
    char *wav = (char *)malloc(44 + (size_t)bytes);
    if (!wav) return 0;
    DWORD riff = 36 + bytes, fmt_len = 16, rate = REC_RATE, bps = REC_RATE * 2;
    WORD tag = 1, ch = 1, align = 2, bits = 16;
    memcpy(wav, "RIFF", 4);      memcpy(wav + 4, &riff, 4);
    memcpy(wav + 8, "WAVEfmt ", 8); memcpy(wav + 16, &fmt_len, 4);
    memcpy(wav + 20, &tag, 2);   memcpy(wav + 22, &ch, 2);
    memcpy(wav + 24, &rate, 4);  memcpy(wav + 28, &bps, 4);
    memcpy(wav + 32, &align, 2); memcpy(wav + 34, &bits, 2);
    memcpy(wav + 36, "data", 4); memcpy(wav + 40, &bytes, 4);
    memcpy(wav + 44, pcm, bytes);
    int ok = write_entire_file(path, wav, 44 + (size_t)bytes);
    free(wav);
    return ok;
}

static DWORD WINAPI rec_thread(LPVOID param) {
    char *path = (char *)param;
    const size_t max_n = (size_t)REC_RATE * REC_MAX_SEC;
    short *pcm = (short *)malloc(max_n * sizeof(short));
    static short chunk[REC_BUFS][REC_BUF_SMP];
    WAVEHDR hdr[REC_BUFS];
    HWAVEIN hwi = NULL;
    WAVEFORMATEX wfx;
    memset(&wfx, 0, sizeof(wfx));
    wfx.wFormatTag = WAVE_FORMAT_PCM; wfx.nChannels = 1; wfx.wBitsPerSample = 16; wfx.nBlockAlign = 2;
    wfx.nSamplesPerSec = REC_RATE; wfx.nAvgBytesPerSec = REC_RATE * 2;

    size_t n = 0;
    UINT dev;
    if (!pcm) {
        rec_fail("memoria insufficiente");
    } else if (!rec_pick_device(&dev)) {
        rec_fail("the chosen microphone is not connected");
    } else if (waveInOpen(&hwi, dev, &wfx, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR) {
        rec_fail("microphone not available");
    } else {
        memset(hdr, 0, sizeof(hdr));
        for (int i = 0; i < REC_BUFS; i++) {
            hdr[i].lpData = (LPSTR)chunk[i];
            hdr[i].dwBufferLength = sizeof(chunk[i]);
            waveInPrepareHeader(hwi, &hdr[i], sizeof(WAVEHDR));
            waveInAddBuffer(hwi, &hdr[i], sizeof(WAVEHDR));
        }
        waveInStart(hwi);
        ULONGLONG t0 = GetTickCount64();
        int next = 0, flushed = 0;
        for (;;) {
            /* Buffers come back in order: drain every finished one */
            while (hdr[next].dwFlags & WHDR_DONE) {
                size_t got = hdr[next].dwBytesRecorded / sizeof(short);
                if (got > max_n - n) got = max_n - n;
                memcpy(pcm + n, chunk[next], got * sizeof(short));
                n += got;
                hdr[next].dwFlags &= ~WHDR_DONE;
                hdr[next].dwBytesRecorded = 0;
                if (!flushed) waveInAddBuffer(hwi, &hdr[next], sizeof(WAVEHDR));
                next = (next + 1) % REC_BUFS;
            }
            if (flushed) break;
            if (g_rec_stop || !g_running || n >= max_n || GetTickCount64() - t0 > (REC_MAX_SEC + 1) * 1000ULL) {
                waveInReset(hwi); /* returns the partly filled buffers: one last drain */
                flushed = 1;
                continue;
            }
            Sleep(10);
        }
        for (int i = 0; i < REC_BUFS; i++) waveInUnprepareHeader(hwi, &hdr[i], sizeof(WAVEHDR));
        waveInClose(hwi);

        int peak = 0;
        for (size_t i = 0; i < n; i++) { int a = abs((int)pcm[i]); if (a > peak) peak = a; }
        if (n < REC_RATE / 4) rec_fail("recording too short");
        else if (peak < 60) rec_fail("the microphone heard nothing");
        else if (!rec_save_wav(path, pcm, n, peak)) rec_fail("file not saved");
    }
    free(pcm);
    free(path);
    InterlockedExchange(&g_rec_active, 0);
    return 0;
}

/* Returns 0 if another recording is running */
static int rec_start(const char *name) {
    if (InterlockedCompareExchange(&g_rec_active, 1, 0) != 0) return 0;
    char *path = name[0] ? (char *)malloc(MAX_PATH_BUF) : NULL;
    HANDLE h = NULL;
    InterlockedExchange(&g_rec_stop, 0);
    if (path) {
        memset(path, 0, MAX_PATH_BUF);
        _snprintf(path, MAX_PATH_BUF - 1, "%s\\%s.wav", g_audio_dir, name);
        h = CreateThread(NULL, 0, rec_thread, path, 0, NULL);
    }
    if (h) { CloseHandle(h); return 1; }
    free(path);
    InterlockedExchange(&g_rec_active, 0);
    rec_fail("recording not started");
    return 1;
}

/* Two seconds from the chosen microphone into audio\<name>.wav, for the "Prova" button. Returns 1 or 0 + reason */
static int rec_test(const char *name, char *err, size_t err_sz) {
    char wav[MAX_PATH_BUF], ef[MAX_PATH_BUF];
    _snprintf(wav, sizeof(wav) - 1, "%s\\%s.wav", g_audio_dir, name);
    _snprintf(ef, sizeof(ef) - 1, "%s\\rec_error.txt", g_ipc_dir);
    strncpy(err, "a recording is already running", err_sz - 1);
    if (g_rec_active) return 0;
    DeleteFileA(wav); DeleteFileA(ef);
    if (!rec_start(name)) return 0;
    ULONGLONG t0 = GetTickCount64();
    while (g_rec_active && GetTickCount64() - t0 < 2000) Sleep(10);
    InterlockedExchange(&g_rec_stop, 1);
    for (int i = 0; i < 300 && g_rec_active; i++) Sleep(10);
    if (GetFileAttributesA(wav) != INVALID_FILE_ATTRIBUTES) return 1;
    char *raw = read_entire_file(ef, NULL);
    strncpy(err, raw ? raw : "no answer from the microphone", err_sz - 1);
    free(raw);
    DeleteFileA(ef);
    return 0;
}

/* ---------- JSON & String Helpers ---------- */

static ULONGLONG get_file_age_ms(const char *path) {
    WIN32_FILE_ATTRIBUTE_DATA fad;
    if (!GetFileAttributesExA(path, GetFileExInfoStandard, &fad)) return 999999;
    FILETIME now_ft;
    GetSystemTimeAsFileTime(&now_ft);
    ULARGE_INTEGER u_now, u_file;
    u_now.LowPart = now_ft.dwLowDateTime; u_now.HighPart = now_ft.dwHighDateTime;
    u_file.LowPart = fad.ftLastWriteTime.dwLowDateTime; u_file.HighPart = fad.ftLastWriteTime.dwHighDateTime;
    return (u_now.QuadPart <= u_file.QuadPart) ? 0 : (u_now.QuadPart - u_file.QuadPart) / 10000ULL;
}

static void get_lan_ip(char *out, size_t out_sz) {
    strcpy(out, "127.0.0.1");
    char host[256] = {0};
    if (gethostname(host, sizeof(host) - 1) != 0) return;
    struct addrinfo hints, *res = NULL, *it = NULL;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(host, NULL, &hints, &res) != 0 || !res) return;
    for (it = res; it; it = it->ai_next) {
        struct sockaddr_in *sin = (struct sockaddr_in *)it->ai_addr;
        char ip[64] = {0};
        if (inet_ntop(AF_INET, &sin->sin_addr, ip, sizeof(ip))) {
            if (strncmp(ip, "127.", 4) != 0 && strncmp(ip, "169.254.", 8) != 0) {
                strncpy(out, ip, out_sz - 1); out[out_sz - 1] = '\0'; break;
            }
        }
    }
    freeaddrinfo(res);
}

static void json_escape_str(const char *in, char *out, size_t out_sz) {
    size_t j = 0;
    for (size_t i = 0; in && in[i] && j + 2 < out_sz; i++) {
        char c = in[i];
        if (c == '\\' || c == '"') { out[j++] = '\\'; out[j++] = c; }
        else if ((unsigned char)c >= 32) { out[j++] = c; }
    }
    out[j] = '\0';
}

static void url_decode(const char *in, char *out, size_t out_sz) {
    size_t j = 0;
    for (size_t i = 0; in[i] && j + 1 < out_sz; i++) {
        if (in[i] == '%' && in[i + 1] && in[i + 2]) {
            char hex[3] = { in[i + 1], in[i + 2], 0 };
            out[j++] = (char)strtol(hex, NULL, 16);
            i += 2;
        } else if (in[i] == '+') { out[j++] = ' '; }
        else { out[j++] = in[i]; }
    }
    out[j] = '\0';
}

static int parse_query_param(const char *query, const char *name, char *out, size_t out_sz) {
    if (!query) return 0;
    size_t nlen = strlen(name);
    const char *p = query;
    while (*p) {
        if (strncmp(p, name, nlen) == 0 && p[nlen] == '=') {
            const char *val = p + nlen + 1;
            const char *amp = strchr(val, '&');
            size_t vlen = amp ? (size_t)(amp - val) : strlen(val);
            char raw[512];
            if (vlen >= sizeof(raw)) vlen = sizeof(raw) - 1;
            memcpy(raw, val, vlen); raw[vlen] = '\0';
            url_decode(raw, out, out_sz);
            return 1;
        }
        const char *amp = strchr(p, '&');
        if (!amp) break;
        p = amp + 1;
    }
    return 0;
}

static int extract_json_str(const char *json, const char *key, char *out, size_t out_sz) {
    char pat[128];
    _snprintf(pat, sizeof(pat) - 1, "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p += strlen(pat);
    while (*p == ' ' || *p == ':' || *p == '\t') p++;
    if (*p != '"') return 0;
    p++;
    size_t j = 0;
    while (*p && *p != '"' && j + 1 < out_sz) {
        if (*p == '\\' && p[1]) p++;
        out[j++] = *p++;
    }
    out[j] = '\0';
    return j > 0;
}

static int extract_json_int(const char *json, const char *key, int *out_val) {
    char pat[128];
    _snprintf(pat, sizeof(pat) - 1, "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p += strlen(pat);
    while (*p == ' ' || *p == ':' || *p == '\t') p++;
    if ((*p >= '0' && *p <= '9') || *p == '-') { *out_val = atoi(p); return 1; }
    return 0;
}

static int extract_json_bool(const char *json, const char *key, int *out_val) {
    char pat[128];
    _snprintf(pat, sizeof(pat) - 1, "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p += strlen(pat);
    while (*p == ' ' || *p == ':' || *p == '\t') p++;
    if (strncmp(p, "true", 4) == 0) { *out_val = 1; return 1; }
    if (strncmp(p, "false", 5) == 0) { *out_val = 0; return 1; }
    return 0;
}

/* ---------- Buttons of wheels, button boxes, shifters and gamepads ----------
 * Only reads: nothing is ever sent to a device. DirectInput, in background and not exclusive, next to the game.
 * (Raw Input is registered once per process and could take the device from the game; joyGetPosEx stops at 32 buttons.)
 * One thread owns every DirectInput object. With no button assigned and no "Assign" in progress it opens nothing.
 * buttons.json is written only here: the editor rewrites ui_prefs.json as a whole and would lose them. */

#define BTN_ACTIONS  4
#define BTN_MAX_DEV  16
#define BTN_CODES    (128 + 4 * 4)   /* 128 buttons, then up/right/down/left of 4 hats */
#define BTN_FRESH_MS 500ULL          /* a press the game did not read in time is dropped, never played later */
#define BTN_LEARN_MS 10000ULL

static const char *BTN_NAME[BTN_ACTIONS] = { "bookmark", "voice", "dellast", "bar" };

typedef struct {
    int   used;
    GUID  inst, prod;      /* this very device; same model, for when it moves to another USB port */
    int   code;
    char  dev[200];        /* UTF-8 */
} BtnBind;

typedef struct {
    IDirectInputDevice8W *d;
    GUID inst, prod;
    char name[200];
    int  primed;           /* what is already held when a device opens (a gear, a switch) is not a press */
    unsigned char prev[BTN_CODES];
} BtnDev;

static CRITICAL_SECTION g_btn_cs;                     /* guards g_btn_bind */
static BtnBind g_btn_bind[BTN_ACTIONS];
static volatile LONG g_btn_online[BTN_ACTIONS];
static volatile LONG64 g_btn_press[BTN_ACTIONS];      /* tick of the last unread press, 0 = none */
static volatile LONG g_btn_rescan = 0;
static volatile LONG g_btn_learn_busy = 0;            /* one "Assign" at a time */
static volatile LONG g_btn_learn = 0;                 /* 0 = no, 1 = waiting for a press, 2 = got it */
static volatile LONG g_btn_learn_cancel = 0;
static BtnBind g_btn_learned;

static void guid_to_str(const GUID *g, char *out, size_t sz) {
    _snprintf(out, sz - 1, "%08lX-%04X-%04X-%02X%02X%02X%02X%02X%02X%02X%02X", (unsigned long)g->Data1, g->Data2, g->Data3,
              g->Data4[0], g->Data4[1], g->Data4[2], g->Data4[3], g->Data4[4], g->Data4[5], g->Data4[6], g->Data4[7]);
    out[sz - 1] = '\0';
}

static int str_to_guid(const char *s, GUID *g) {
    unsigned long a; unsigned int b, c, d[8];
    if (sscanf(s, "%8lx-%4x-%4x-%2x%2x%2x%2x%2x%2x%2x%2x", &a, &b, &c, &d[0], &d[1], &d[2], &d[3], &d[4], &d[5], &d[6], &d[7]) != 11) return 0;
    g->Data1 = a; g->Data2 = (WORD)b; g->Data3 = (WORD)c;
    for (int i = 0; i < 8; i++) g->Data4[i] = (BYTE)d[i];
    return 1;
}

static int btn_action(const char *name) {
    for (int i = 0; i < BTN_ACTIONS; i++) if (strcmp(name, BTN_NAME[i]) == 0) return i;
    return -1;
}

static void btn_load(void) {
    char *raw = read_entire_file(g_buttons_file, NULL);
    if (!raw) return;
    for (int i = 0; i < BTN_ACTIONS; i++) {
        BtnBind b; memset(&b, 0, sizeof(b));
        char key[48], inst[64] = {0}, prod[64] = {0};
        _snprintf(key, sizeof(key) - 1, "%s_code", BTN_NAME[i]); key[sizeof(key) - 1] = '\0';
        if (!extract_json_int(raw, key, &b.code) || b.code < 0 || b.code >= BTN_CODES) continue;
        _snprintf(key, sizeof(key) - 1, "%s_inst", BTN_NAME[i]); extract_json_str(raw, key, inst, sizeof(inst));
        _snprintf(key, sizeof(key) - 1, "%s_prod", BTN_NAME[i]); extract_json_str(raw, key, prod, sizeof(prod));
        _snprintf(key, sizeof(key) - 1, "%s_dev", BTN_NAME[i]);  extract_json_str(raw, key, b.dev, sizeof(b.dev));
        if (!str_to_guid(inst, &b.inst) || !str_to_guid(prod, &b.prod)) continue;
        b.used = 1;
        g_btn_bind[i] = b;
    }
    free(raw);
}

/* Called with g_btn_cs held */
static int btn_save(void) {
    char out[4096] = "{", item[900], inst[64], prod[64], dev[420];
    int first = 1;
    for (int i = 0; i < BTN_ACTIONS; i++) {
        const BtnBind *b = &g_btn_bind[i];
        if (!b->used) continue;
        guid_to_str(&b->inst, inst, sizeof(inst)); guid_to_str(&b->prod, prod, sizeof(prod));
        json_escape_str(b->dev, dev, sizeof(dev));
        _snprintf(item, sizeof(item) - 1, "%s\n\"%s_code\":%d,\"%s_inst\":\"%s\",\"%s_prod\":\"%s\",\"%s_dev\":\"%s\"", first ? "" : ",",
                  BTN_NAME[i], b->code, BTN_NAME[i], inst, BTN_NAME[i], prod, BTN_NAME[i], dev);
        item[sizeof(item) - 1] = '\0';
        strcat(out, item); first = 0;
    }
    strcat(out, "\n}\n");
    return write_entire_file(g_buttons_file, out, strlen(out));
}

static void btn_json(char *out, size_t sz) {
    out[0] = '\0';
    strcat(out, "{\"buttons\":{");
    EnterCriticalSection(&g_btn_cs);
    int first = 1;
    for (int i = 0; i < BTN_ACTIONS; i++) {
        const BtnBind *b = &g_btn_bind[i];
        if (!b->used) continue;
        char dev[420], item[600];
        json_escape_str(b->dev, dev, sizeof(dev));
        _snprintf(item, sizeof(item) - 1, "%s\"%s\":{\"device\":\"%s\",\"code\":%d,\"online\":%s}", first ? "" : ",",
                  BTN_NAME[i], dev, b->code, g_btn_online[i] ? "true" : "false");
        item[sizeof(item) - 1] = '\0';
        if (strlen(out) + strlen(item) + 8 < sz) { strcat(out, item); first = 0; }
    }
    LeaveCriticalSection(&g_btn_cs);
    strcat(out, "}}");
}

/* Waits for a button on any device and gives it to the action. Returns "ok", "timeout", "cancelled", "busy" or "error" */
static const char *btn_learn(int action) {
    if (InterlockedCompareExchange(&g_btn_learn_busy, 1, 0) != 0) return "busy";
    const char *res = "timeout";
    InterlockedExchange(&g_btn_learn_cancel, 0);
    InterlockedExchange(&g_btn_learn, 1);
    ULONGLONG t0 = GetTickCount64();
    while (g_running && g_btn_learn == 1 && GetTickCount64() - t0 < BTN_LEARN_MS) {
        if (g_btn_learn_cancel) { res = "cancelled"; break; }
        Sleep(20);
    }
    if (InterlockedExchange(&g_btn_learn, 0) == 2) {
        EnterCriticalSection(&g_btn_cs);
        for (int i = 0; i < BTN_ACTIONS; i++) {   /* a button does one thing only */
            BtnBind *b = &g_btn_bind[i];
            if (b->used && b->code == g_btn_learned.code && IsEqualGUID(&b->inst, &g_btn_learned.inst)) b->used = 0;
        }
        g_btn_bind[action] = g_btn_learned;
        res = btn_save() ? "ok" : "error";
        LeaveCriticalSection(&g_btn_cs);
        InterlockedExchange(&g_btn_online[action], 1);
    }
    InterlockedExchange(&g_btn_rescan, 1);
    InterlockedExchange(&g_btn_learn_busy, 0);
    return res;
}

static void btn_clear(int action) {
    EnterCriticalSection(&g_btn_cs);
    memset(&g_btn_bind[action], 0, sizeof(BtnBind));
    btn_save();
    LeaveCriticalSection(&g_btn_cs);
    InterlockedExchange(&g_btn_rescan, 1);
}

typedef struct { DIDEVICEINSTANCEW found[BTN_MAX_DEV]; int n; } BtnFound;

static BOOL CALLBACK btn_enum_cb(const DIDEVICEINSTANCEW *di, void *ctx) {
    BtnFound *f = (BtnFound *)ctx;
    if (f->n < BTN_MAX_DEV) f->found[f->n++] = *di;
    return f->n < BTN_MAX_DEV ? DIENUM_CONTINUE : DIENUM_STOP;
}

static void btn_close(BtnDev *v) {
    IDirectInputDevice8_Unacquire(v->d);
    IDirectInputDevice8_Release(v->d);
    memset(v, 0, sizeof(*v));
}

/* Is there a button assigned on this device? */
static int btn_matches(const BtnBind *b, const GUID *inst, const GUID *prod, const BtnFound *f) {
    if (!b->used) return 0;
    if (IsEqualGUID(&b->inst, inst)) return 1;
    if (!IsEqualGUID(&b->prod, prod)) return 0;
    /* Same model: good only if the very one is not there, e.g. moved to another USB port */
    for (int i = 0; i < f->n; i++) if (IsEqualGUID(&b->inst, &f->found[i].guidInstance)) return 0;
    return 1;
}

static int btn_read(BtnDev *v, unsigned char *now) {
    DIJOYSTATE2 st;
    HRESULT hr = IDirectInputDevice8_Poll(v->d);
    if (FAILED(hr)) { IDirectInputDevice8_Acquire(v->d); IDirectInputDevice8_Poll(v->d); }
    if (FAILED(IDirectInputDevice8_GetDeviceState(v->d, sizeof(st), &st))) return 0;
    for (int i = 0; i < 128; i++) now[i] = (st.rgbButtons[i] & 0x80) ? 1 : 0;
    for (int h = 0; h < 4; h++) {
        DWORD p = st.rgdwPOV[h];
        for (int k = 0; k < 4; k++) now[128 + h * 4 + k] = 0;
        if (LOWORD(p) != 0xFFFF) now[128 + h * 4 + ((p + 4500) / 9000) % 4] = 1;
    }
    return 1;
}

static DWORD WINAPI buttons_thread(LPVOID unused) {
    (void)unused;
    static BtnDev dev[BTN_MAX_DEV];
    static BtnFound found;
    BtnBind bind[BTN_ACTIONS];
    IDirectInput8W *di = NULL;
    HWND wnd = NULL;
    int learning = 0;
    ULONGLONG next_scan = 0;

    while (g_running) {
        int want_learn = g_btn_learn == 1, any = 0;
        EnterCriticalSection(&g_btn_cs);
        memcpy(bind, g_btn_bind, sizeof(bind));
        LeaveCriticalSection(&g_btn_cs);
        for (int i = 0; i < BTN_ACTIONS; i++) any |= bind[i].used;

        if (!any && !want_learn) {
            for (int i = 0; i < BTN_MAX_DEV; i++) if (dev[i].d) btn_close(&dev[i]);
            learning = 0; next_scan = 0;
            Sleep(50);
            continue;
        }
        if (!di) {
            if (FAILED(DirectInput8Create(g_hModule, DIRECTINPUT_VERSION, &IID_IDirectInput8W, (void **)&di, NULL))) { di = NULL; Sleep(2000); continue; }
            /* Never shown: DirectInput wants a window of this process */
            wnd = CreateWindowExW(0, L"STATIC", L"", WS_POPUP, 0, 0, 0, 0, NULL, NULL, g_hModule, NULL);
        }
        MSG msg;
        while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) DispatchMessageW(&msg);

        /* Scan: at once when something changed, every 5 s only while an assigned device is missing */
        if (InterlockedExchange(&g_btn_rescan, 0) || want_learn != learning) next_scan = 0;
        learning = want_learn;
        if (GetTickCount64() >= next_scan) {
            memset(&found, 0, sizeof(found));
            IDirectInput8_EnumDevices(di, DI8DEVCLASS_GAMECTRL, btn_enum_cb, &found, DIEDFL_ATTACHEDONLY);
            for (int i = 0; i < BTN_MAX_DEV; i++) {
                if (!dev[i].d) continue;
                int keep = 0, there = 0;
                for (int k = 0; k < found.n; k++) there |= IsEqualGUID(&dev[i].inst, &found.found[k].guidInstance);
                for (int k = 0; k < BTN_ACTIONS; k++) keep |= btn_matches(&bind[k], &dev[i].inst, &dev[i].prod, &found);
                if (!there || !(keep || learning)) btn_close(&dev[i]);
            }
            for (int k = 0; k < found.n; k++) {
                const DIDEVICEINSTANCEW *fi = &found.found[k];
                int need = learning, have = 0, slot = -1;
                for (int i = 0; i < BTN_ACTIONS; i++) need |= btn_matches(&bind[i], &fi->guidInstance, &fi->guidProduct, &found);
                for (int i = 0; i < BTN_MAX_DEV; i++) {
                    if (dev[i].d) have |= IsEqualGUID(&dev[i].inst, &fi->guidInstance);
                    else if (slot < 0) slot = i;
                }
                if (!need || have || slot < 0) continue;
                BtnDev *v = &dev[slot];
                if (FAILED(IDirectInput8_CreateDevice(di, &fi->guidInstance, &v->d, NULL))) { v->d = NULL; continue; }
                if (FAILED(IDirectInputDevice8_SetDataFormat(v->d, &c_dfDIJoystick2))
                    || FAILED(IDirectInputDevice8_SetCooperativeLevel(v->d, wnd, DISCL_BACKGROUND | DISCL_NONEXCLUSIVE))) { btn_close(v); continue; }
                v->inst = fi->guidInstance; v->prod = fi->guidProduct; v->primed = 0;
                WideCharToMultiByte(CP_UTF8, 0, fi->tszProductName, -1, v->name, sizeof(v->name), NULL, NULL);
                v->name[sizeof(v->name) - 1] = '\0';
                IDirectInputDevice8_Acquire(v->d);
            }
            next_scan = GetTickCount64() + 5000;
        }

        LONG online[BTN_ACTIONS] = {0};
        for (int i = 0; i < BTN_MAX_DEV; i++) {
            BtnDev *v = &dev[i];
            unsigned char now[BTN_CODES];
            if (!v->d) continue;
            if (!btn_read(v, now)) { v->primed = 0; continue; }
            for (int k = 0; k < BTN_ACTIONS; k++) if (btn_matches(&bind[k], &v->inst, &v->prod, &found)) online[k] = 1;
            if (v->primed) {
                for (int c = 0; c < BTN_CODES; c++) {
                    if (!now[c] || v->prev[c]) continue;
                    if (learning) {
                        if (g_btn_learn != 1) break;
                        memset(&g_btn_learned, 0, sizeof(g_btn_learned));
                        g_btn_learned.used = 1; g_btn_learned.code = c;
                        g_btn_learned.inst = v->inst; g_btn_learned.prod = v->prod;
                        memcpy(g_btn_learned.dev, v->name, sizeof(g_btn_learned.dev));
                        InterlockedCompareExchange(&g_btn_learn, 2, 1);
                        break;
                    }
                    for (int k = 0; k < BTN_ACTIONS; k++)
                        if (bind[k].code == c && btn_matches(&bind[k], &v->inst, &v->prod, &found))
                            InterlockedExchange64(&g_btn_press[k], (LONG64)GetTickCount64());
                }
            }
            memcpy(v->prev, now, sizeof(now));
            v->primed = 1;
        }
        int missing = 0;
        for (int k = 0; k < BTN_ACTIONS; k++) {
            InterlockedExchange(&g_btn_online[k], online[k]);
            if (bind[k].used && !online[k]) missing = 1;
        }
        if (!missing && !learning) next_scan = GetTickCount64() + 1000;
        Sleep(10);
    }
    return 0;
}

/* For the Lua: called with true it returns true (its own argument) when there is a fresh press, otherwise nothing */
static int btn_take(int action) {
    LONG64 t = InterlockedExchange64(&g_btn_press[action], 0);
    return (t != 0 && GetTickCount64() - (ULONGLONG)t <= BTN_FRESH_MS) ? 1 : 0;
}

/* Dynamic growable string buffer for large Voice Packs (500+ tokens) */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} StrBuf;

static int sb_init(StrBuf *sb, size_t initial) {
    sb->data = (char *)malloc(initial);
    if (!sb->data) { sb->len = sb->cap = 0; return 0; }
    sb->data[0] = '\0';
    sb->len = 0;
    sb->cap = initial;
    return 1;
}

static int sb_append_n(StrBuf *sb, const char *s, size_t n) {
    if (!sb->data) return 0;
    if (sb->len + n + 1 > sb->cap) {
        size_t ncap = (sb->len + n + 1) * 2;
        char *nb = (char *)realloc(sb->data, ncap);
        if (!nb) return 0;
        sb->data = nb;
        sb->cap = ncap;
    }
    memcpy(sb->data + sb->len, s, n);
    sb->len += n;
    sb->data[sb->len] = '\0';
    return 1;
}

static int sb_append(StrBuf *sb, const char *s) {
    return sb_append_n(sb, s, strlen(s));
}

/* List profiles, custom audio clips, voice packs, and Windows audio devices */
static void build_profiles_json(const char *table_name, char *out, size_t out_sz) {
    strcpy(out, "[\"Stock\"");
    if (!table_name || !table_name[0]) { strcat(out, "]"); return; }
    char safe_tbl[256]; sanitize_id(table_name, safe_tbl, sizeof(safe_tbl));
    char prefix[280]; _snprintf(prefix, sizeof(prefix) - 1, "%s__", safe_tbl);
    size_t pref_len = strlen(prefix);
    char pattern[MAX_PATH_BUF]; _snprintf(pattern, sizeof(pattern) - 1, "%s\\%s*.json", g_profiles_dir, prefix);

    WIN32_FIND_DATAA fd;
    HANDLE hFind = FindFirstFileA(pattern, &fd);
    if (hFind != INVALID_HANDLE_VALUE) {
        do {
            const char *fn = fd.cFileName; size_t flen = strlen(fn);
            if (flen > pref_len + 5 && _stricmp(fn + flen - 5, ".json") == 0) {
                char pname[256] = {0}; size_t nlen = flen - pref_len - 5;
                if (nlen >= sizeof(pname)) nlen = sizeof(pname) - 1;
                memcpy(pname, fn + pref_len, nlen);
                if (_stricmp(pname, "Stock") != 0) {
                    char esc[300]; json_escape_str(pname, esc, sizeof(esc));
                    if (strlen(out) + strlen(esc) + 8 < out_sz) { strcat(out, ",\""); strcat(out, esc); strcat(out, "\""); }
                }
            }
        } while (FindNextFileA(hFind, &fd));
        FindClose(hFind);
    }
    strcat(out, "]");
}

static char *build_audio_list_json_alloc(void) {
    StrBuf sb;
    if (!sb_init(&sb, 16384)) return NULL;
    sb_append(&sb, "{\"clips\":[");
    char pat[MAX_PATH_BUF];
    _snprintf(pat, sizeof(pat) - 1, "%s\\*.wav", g_audio_dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pat, &fd);
    int first = 1;
    if (h != INVALID_HANDLE_VALUE) {
        do {
            size_t flen = strlen(fd.cFileName);
            if (flen > 4) {
                char id[256] = {0}, esc[300], item[400];
                size_t n = flen - 4; if (n >= sizeof(id)) n = sizeof(id) - 1;
                memcpy(id, fd.cFileName, n);
                json_escape_str(id, esc, sizeof(esc));
                _snprintf(item, sizeof(item) - 1, "%s{\"id\":\"%s\",\"size\":%lu}", first ? "" : ",", esc, (unsigned long)fd.nFileSizeLow);
                sb_append(&sb, item);
                first = 0;
            }
        } while (FindNextFileA(h, &fd));
        FindClose(h);
    }
    sb_append(&sb, "]}");
    return sb.data;
}

static char *build_voicepacks_json_alloc(void) {
    StrBuf sb;
    if (!sb_init(&sb, 8192)) return NULL;
    sb_append(&sb, "{\"packs\":[");
    char pat[MAX_PATH_BUF];
    _snprintf(pat, sizeof(pat) - 1, "%s\\*", g_packs_dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pat, &fd);
    int first = 1;
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if ((fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) &&
                strcmp(fd.cFileName, ".") != 0 && strcmp(fd.cFileName, "..") != 0) {
                int cnt = 0;
                char p2[MAX_PATH_BUF];
                _snprintf(p2, sizeof(p2) - 1, "%s\\%s\\*.wav", g_packs_dir, fd.cFileName);
                WIN32_FIND_DATAA fd2;
                HANDLE h2 = FindFirstFileA(p2, &fd2);
                if (h2 != INVALID_HANDLE_VALUE) {
                    do { cnt++; } while (FindNextFileA(h2, &fd2));
                    FindClose(h2);
                }
                char mp[MAX_PATH_BUF];
                _snprintf(mp, sizeof(mp) - 1, "%s\\%s\\pack.json", g_packs_dir, fd.cFileName);
                int has_manifest = (GetFileAttributesA(mp) != INVALID_FILE_ATTRIBUTES) ? 1 : 0;
                char esc[300], item[450];
                json_escape_str(fd.cFileName, esc, sizeof(esc));
                _snprintf(item, sizeof(item) - 1, "%s{\"name\":\"%s\",\"count\":%d,\"hasManifest\":%s}",
                          first ? "" : ",", esc, cnt, has_manifest ? "true" : "false");
                sb_append(&sb, item);
                first = 0;
            }
        } while (FindNextFileA(h, &fd));
        FindClose(h);
    }
    sb_append(&sb, "]}");
    return sb.data;
}

/* ---------- Languages of the editor (web/i18n.js) ---------- */

/* A language id is the file name without .json: letters, digits, '-' and '_' */
static int valid_lang_id(const char *id) {
    size_t n = 0;
    for (; id[n]; n++) {
        char c = id[n];
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return 0;
    }
    return n > 0 && n <= 32;
}

static void append_lang_ids(StrBuf *sb, const char *dir) {
    char pat[MAX_PATH_BUF];
    _snprintf(pat, sizeof(pat) - 1, "%s\\*.json", dir);
    pat[sizeof(pat) - 1] = '\0';
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pat, &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    int first = 1;
    do {
        char id[64] = {0};
        char *ext = strrchr(fd.cFileName, '.');
        if ((fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || !ext || _stricmp(ext, ".json") != 0) continue;
        if ((size_t)(ext - fd.cFileName) >= sizeof(id)) continue;
        memcpy(id, fd.cFileName, (size_t)(ext - fd.cFileName));
        if (!valid_lang_id(id)) continue;
        char item[80];
        _snprintf(item, sizeof(item) - 1, "%s\"%s\"", first ? "" : ",", id);
        item[sizeof(item) - 1] = '\0';
        sb_append(sb, item);
        first = 0;
    } while (FindNextFileA(h, &fd));
    FindClose(h);
}

static char *build_lang_json_alloc(void) {
    StrBuf sb;
    if (!sb_init(&sb, 1024)) return NULL;
    char shipped[MAX_PATH_BUF];
    _snprintf(shipped, sizeof(shipped) - 1, "%s\\lang", g_web_dir);
    shipped[sizeof(shipped) - 1] = '\0';
    sb_append(&sb, "{\"shipped\":[");
    append_lang_ids(&sb, shipped);
    sb_append(&sb, "],\"user\":[");
    append_lang_ids(&sb, g_lang_dir);
    sb_append(&sb, "]}");
    return sb.data;
}

static char *build_pack_detail_json_alloc(const char *pack_name) {
    char spack[128]; sanitize_id(pack_name, spack, sizeof(spack));
    StrBuf sb;
    if (!sb_init(&sb, 16384)) return NULL;
    char hdr[256];
    _snprintf(hdr, sizeof(hdr) - 1, "{\"name\":\"%s\",\"tokens\":[", spack);
    sb_append(&sb, hdr);

    char pat[MAX_PATH_BUF];
    _snprintf(pat, sizeof(pat) - 1, "%s\\%s\\*.wav", g_packs_dir, spack);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pat, &fd);
    int first = 1;
    if (h != INVALID_HANDLE_VALUE) {
        do {
            size_t flen = strlen(fd.cFileName);
            if (flen > 4) {
                char tk[180] = {0}, esc[220], item[260];
                size_t n = flen - 4; if (n >= sizeof(tk)) n = sizeof(tk) - 1;
                memcpy(tk, fd.cFileName, n);
                json_escape_str(tk, esc, sizeof(esc));
                _snprintf(item, sizeof(item) - 1, "%s\"%s\"", first ? "" : ",", esc);
                sb_append(&sb, item);
                first = 0;
            }
        } while (FindNextFileA(h, &fd));
        FindClose(h);
    }

    sb_append(&sb, "],\"manifest\":");
    char mpath[MAX_PATH_BUF];
    _snprintf(mpath, sizeof(mpath) - 1, "%s\\%s\\pack.json", g_packs_dir, spack);
    size_t mlen = 0;
    char *mraw = read_entire_file(mpath, &mlen);
    if (mraw && mlen >= 2 && mraw[0] == '{') {
        sb_append_n(&sb, mraw, mlen);
    } else {
        sb_append(&sb, "{}");
    }
    free(mraw);
    sb_append(&sb, "}");
    return sb.data;
}

static int delete_voicepack_dir(const char *pack_name) {
    char spack[128]; sanitize_id(pack_name, spack, sizeof(spack));
    if (!spack[0]) return 0;
    char dir[MAX_PATH_BUF], pat[MAX_PATH_BUF];
    _snprintf(dir, sizeof(dir) - 1, "%s\\%s", g_packs_dir, spack);
    _snprintf(pat, sizeof(pat) - 1, "%s\\*", dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pat, &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
                char fp[MAX_PATH_BUF];
                _snprintf(fp, sizeof(fp) - 1, "%s\\%s", dir, fd.cFileName);
                DeleteFileA(fp);
            }
        } while (FindNextFileA(h, &fd));
        FindClose(h);
    }
    return RemoveDirectoryA(dir) ? 1 : 0;
}

static void build_audio_devices_json(char *out, size_t out_sz) {
    strcpy(out, "{\"devices\":[{\"id\":-1,\"name\":\"Windows default\"}");
    UINT num = waveOutGetNumDevs();
    for (UINT i = 0; i < num; i++) {
        WAVEOUTCAPSA caps;
        if (waveOutGetDevCapsA(i, &caps, sizeof(caps)) == MMSYSERR_NOERROR) {
            char esc[256], item[320];
            json_escape_str(caps.szPname, esc, sizeof(esc));
            _snprintf(item, sizeof(item) - 1, ",{\"id\":%u,\"name\":\"%s\"}", i, esc);
            if (strlen(out) + strlen(item) + 16 < out_sz) strcat(out, item);
        }
    }
    strcat(out, "]}");
}

static void build_rec_devices_json(char *out, size_t out_sz) {
    strcpy(out, "{\"devices\":[");
    int first = 1;
    for (UINT i = 0; i < waveInGetNumDevs(); i++) {
        char name[256], esc[300], item[320];
        if (!rec_device_name(i, name, sizeof(name))) continue;
        json_escape_str(name, esc, sizeof(esc));
        _snprintf(item, sizeof(item) - 1, "%s\"%s\"", first ? "" : ",", esc);
        if (strlen(out) + strlen(item) + 16 < out_sz) { strcat(out, item); first = 0; }
    }
    strcat(out, "]}");
}

static char *build_stage_with_profiles(void) {
    size_t len = 0;
    char *raw = read_entire_file(g_stage_file, &len);
    if (!raw || len < 2) { free(raw); return NULL; }
    char *end = strrchr(raw, '}');
    if (!end) { free(raw); return NULL; }
    char tname[256] = {0};
    extract_json_str(raw, "table_name", tname, sizeof(tname));
    char profs[4096];
    build_profiles_json(tname, profs, sizeof(profs));
    size_t pref = (size_t)(end - raw);
    size_t total = pref + strlen(profs) + 32;
    char *out = (char *)malloc(total);
    if (!out) { free(raw); return NULL; }
    memcpy(out, raw, pref);
    _snprintf(out + pref, total - pref, ",\"profiles\":%s}", profs);
    free(raw);
    return out;
}

static char *build_live_with_conn(int *out_stage_rev) {
    size_t len = 0;
    char *raw = read_entire_file(g_live_file, &len);
    if (!raw || len < 2) { free(raw); return NULL; }
    char *end = strrchr(raw, '}');
    if (!end) { free(raw); return NULL; }
    if (out_stage_rev) { int r = -1; if (extract_json_int(raw, "stage_rev", &r)) *out_stage_rev = r; }
    int connected = (get_file_age_ms(g_live_file) < 3000ULL) ? 1 : 0;
    size_t pref = (size_t)(end - raw);
    size_t total = pref + 64;
    char *out = (char *)malloc(total);
    if (!out) { free(raw); return NULL; }
    memcpy(out, raw, pref);
    _snprintf(out + pref, total - pref, ",\"connected\":%s,\"custom_playing\":%s}",
              connected ? "true" : "false", g_audio_playing ? "true" : "false");
    free(raw);
    return out;
}

static LONG write_command_json(const char *body, size_t body_len) {
    if (!body || body_len < 2) return 0;
    const char *end = body + body_len - 1;
    while (end > body && *end != '}') end--;
    if (*end != '}') return 0;
    EnterCriticalSection(&g_cmd_cs);
    LONG seq = InterlockedIncrement(&g_cmd_seq);
    size_t pref = (size_t)(end - body);
    size_t total = pref + 32;
    char *buf = (char *)malloc(total);
    if (buf) {
        memcpy(buf, body, pref);
        int has_fields = 0;
        for (size_t i = 0; i < pref; i++) { if (body[i] == ':') { has_fields = 1; break; } }
        _snprintf(buf + pref, total - pref, "%s\"seq\":%ld}", has_fields ? "," : "", (long)seq);
        /* One command at a time: the Lua deletes cmd.json once read. Without this wait, two commands sent together lost the first.
           The limit covers a paused or loading game, which reads nothing. */
        for (int i = 0; i < 60 && GetFileAttributesA(g_cmd_file) != INVALID_FILE_ATTRIBUTES; i++) Sleep(10);
        write_entire_file(g_cmd_file, buf, strlen(buf));
        free(buf);
    }
    LeaveCriticalSection(&g_cmd_cs);
    return seq;
}

/* ---------- HTTP Helpers ---------- */

static int send_all(SOCKET s, const char *data, int len) {
    int sent = 0;
    while (sent < len) {
        int n = send(s, data + sent, len - sent, 0);
        if (n <= 0) return 0;
        sent += n;
    }
    return 1;
}

static void send_response(SOCKET s, int code, const char *status, const char *ctype, const char *body, size_t body_len) {
    char hdr[512];
    int hlen = _snprintf(hdr, sizeof(hdr) - 1,
        "HTTP/1.1 %d %s\r\n"
        "Content-Type: %s\r\n"
        "Content-Length: %zu\r\n"
        "Cache-Control: no-store\r\n"
        "X-Frame-Options: DENY\r\n"
        "Connection: close\r\n\r\n",
        code, status, ctype, body_len);
    send_all(s, hdr, hlen);
    if (body && body_len > 0) send_all(s, body, (int)body_len);
}

static const char *mime_for_path(const char *p) {
    const char *ext = strrchr(p, '.');
    if (!ext) return "application/octet-stream";
    if (_stricmp(ext, ".html") == 0) return "text/html; charset=utf-8";
    if (_stricmp(ext, ".css")  == 0) return "text/css; charset=utf-8";
    if (_stricmp(ext, ".js")   == 0) return "application/javascript; charset=utf-8";
    if (_stricmp(ext, ".json") == 0) return "application/json; charset=utf-8";
    if (_stricmp(ext, ".wav")  == 0) return "audio/wav";
    if (_stricmp(ext, ".svg")  == 0) return "image/svg+xml";
    if (_stricmp(ext, ".ico")  == 0) return "image/x-icon";
    if (_stricmp(ext, ".png")  == 0) return "image/png";
    return "application/octet-stream";
}

/* ---------- Who may talk to the server ----------
 * The game, the bar, the keys and the device buttons never come through here: they call the DLL directly.
 *   - Host and Origin must be our own address: a web site open in the browser is refused, also when it makes its own
 *     name point to this PC (DNS rebinding).
 *   - Another device needs the access code. It is inside the address given by the tablet button of the editor and
 *     is then kept in a cookie. Delete lan_code.txt and restart the game to have a new one. */

#define LAN_CODE_LEN 8
static const char LAN_ABC[] = "abcdefghjkmnpqrstuvwxyz23456789";   /* without 0 o 1 i l: it may be typed by hand */
static char g_lan_code[LAN_CODE_LEN + 1];   /* empty = other devices stay out */

static void lan_code_load(void) {
    char path[MAX_PATH_BUF], code[LAN_CODE_LEN + 1] = {0};
    size_t len = 0;
    _snprintf(path, sizeof(path) - 1, "%s\\lan_code.txt", g_studio_dir); path[sizeof(path) - 1] = '\0';
    char *raw = read_entire_file(path, &len);
    if (raw && len >= LAN_CODE_LEN && strspn(raw, LAN_ABC) == LAN_CODE_LEN) {
        memcpy(g_lan_code, raw, LAN_CODE_LEN);
        free(raw);
        return;
    }
    free(raw);
    for (int i = 0; i < LAN_CODE_LEN; i++) {
        unsigned int r;
        if (rand_s(&r) != 0) return;
        code[i] = LAN_ABC[r % (sizeof(LAN_ABC) - 1)];
    }
    memcpy(g_lan_code, code, LAN_CODE_LEN);
    write_entire_file(path, code, LAN_CODE_LEN);
}

/* Value of a header, 0 if missing. Does not look past hdr_end. */
static int get_header(const char *buf, const char *hdr_end, const char *name, char *out, size_t out_sz) {
    size_t nlen = strlen(name);
    const char *p = strstr(buf, "\r\n");
    out[0] = '\0';
    while (p && p < hdr_end) {
        p += 2;
        const char *eol = strstr(p, "\r\n");
        if (!eol) return 0;
        if ((size_t)(eol - p) > nlen && _strnicmp(p, name, nlen) == 0 && p[nlen] == ':') {
            const char *v = p + nlen + 1;
            while (v < eol && (*v == ' ' || *v == '\t')) v++;
            size_t n = (size_t)(eol - v);
            if (n >= out_sz) n = out_sz - 1;
            memcpy(out, v, n); out[n] = '\0';
            return 1;
        }
        p = eol;
    }
    return 0;
}

static int code_is(const char *s) {
    return g_lan_code[0] && strncmp(s, g_lan_code, LAN_CODE_LEN) == 0 &&
           (s[LAN_CODE_LEN] == '\0' || s[LAN_CODE_LEN] == ';' || s[LAN_CODE_LEN] == '&' || s[LAN_CODE_LEN] == ' ');
}

enum { REQ_REFUSED = 0, REQ_OK, REQ_NEED_CODE, REQ_CODE_GIVEN };

/* *local = the request comes from this PC, through 127.0.0.1 */
static int check_request(SOCKET s, const char *buf, const char *hdr_end, int *local) {
    struct sockaddr_in peer, me;
    int plen = sizeof(peer), mlen = sizeof(me);
    char host[128], origin[160], site[32], cookie[2048], ip[64] = {0}, want[96], want_origin[112];
    *local = 0;
    if (getpeername(s, (struct sockaddr *)&peer, &plen) != 0 || getsockname(s, (struct sockaddr *)&me, &mlen) != 0) return REQ_REFUSED;
    *local = (ntohl(peer.sin_addr.s_addr) >> 24) == 127;

    if (!inet_ntop(AF_INET, &me.sin_addr, ip, sizeof(ip))) return REQ_REFUSED;
    _snprintf(want, sizeof(want) - 1, "%s:%d", ip, STUDIO_PORT); want[sizeof(want) - 1] = '\0';
    if (!get_header(buf, hdr_end, "Host", host, sizeof(host))) return REQ_REFUSED;
    if (strcmp(host, want) != 0) {
        char lh[32];
        _snprintf(lh, sizeof(lh) - 1, "localhost:%d", STUDIO_PORT); lh[sizeof(lh) - 1] = '\0';
        if (!*local || _stricmp(host, lh) != 0) return REQ_REFUSED;
    }
    if (get_header(buf, hdr_end, "Origin", origin, sizeof(origin))) {
        _snprintf(want_origin, sizeof(want_origin) - 1, "http://%s", host); want_origin[sizeof(want_origin) - 1] = '\0';
        if (_stricmp(origin, want_origin) != 0) return REQ_REFUSED;
    }
    const char *path = strchr(buf, ' ');
    path = path ? path + 1 : buf;
    /* Images and scripts asked by another site carry no Origin, but the browser says where they come from */
    if (strncmp(path, "/api/", 5) == 0 && get_header(buf, hdr_end, "Sec-Fetch-Site", site, sizeof(site)) &&
        strcmp(site, "same-origin") != 0 && strcmp(site, "none") != 0) return REQ_REFUSED;

    if (*local) return REQ_OK;
    if (strncmp(buf, "GET /?k=", 8) == 0 && code_is(buf + 8)) return REQ_CODE_GIVEN;
    if (get_header(buf, hdr_end, "Cookie", cookie, sizeof(cookie))) {
        for (const char *p = cookie; p; ) {
            while (*p == ' ') p++;
            if (strncmp(p, "acrps=", 6) == 0 && code_is(p + 6)) return REQ_OK;
            p = strchr(p, ';');
            if (p) p++;
        }
    }
    return REQ_NEED_CODE;
}

static void send_refusal(SOCKET s, int verdict) {
    if (verdict == REQ_CODE_GIVEN) {
        char hdr[320];
        int n = _snprintf(hdr, sizeof(hdr) - 1,
            "HTTP/1.1 302 Found\r\n"
            "Location: /\r\n"
            "Set-Cookie: acrps=%s; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict\r\n"
            "Cache-Control: no-store\r\n"
            "Content-Length: 0\r\n"
            "Connection: close\r\n\r\n", g_lan_code);
        send_all(s, hdr, n);
    } else {
        const char *msg = verdict == REQ_NEED_CODE
            ? "ACR Pacenote Studio\n\nOpen the address shown by the tablet button of the editor on the PC: it contains the access code.\n"
              "Apri l'indirizzo mostrato dal pulsante tablet dell'editor sul PC: contiene il codice di accesso.\n"
            : "Forbidden";
        send_response(s, 403, "Forbidden", "text/plain; charset=utf-8", msg, strlen(msg));
    }
}

/* ---------- SSE Streaming ---------- */

static void handle_sse(SOCKET s) {
    const char *hdr =
        "HTTP/1.1 200 OK\r\n"
        "Content-Type: text/event-stream\r\n"
        "Cache-Control: no-cache\r\n"
        "Connection: keep-alive\r\n\r\n";
    if (!send_all(s, hdr, (int)strlen(hdr))) return;

    int last_stage_rev = -1;
    char *last_live = NULL;
    ULONGLONG last_hb = GetTickCount64();

    char *st = build_stage_with_profiles();
    if (st) {
        int r = -1; extract_json_int(st, "rev", &r); last_stage_rev = r;
        send_all(s, "event: stage\ndata: ", 19);
        send_all(s, st, (int)strlen(st));
        send_all(s, "\n\n", 2);
        free(st);
    }

    while (g_running) {
        int cur_rev = -1;
        char *lv = build_live_with_conn(&cur_rev);
        if (lv) {
            if (!last_live || strcmp(lv, last_live) != 0) {
                if (!send_all(s, "event: live\ndata: ", 18) || !send_all(s, lv, (int)strlen(lv)) || !send_all(s, "\n\n", 2)) {
                    free(lv); break;
                }
                free(last_live); last_live = lv; last_hb = GetTickCount64();
            } else { free(lv); }
            if (cur_rev >= 0 && cur_rev != last_stage_rev) {
                char *st2 = build_stage_with_profiles();
                if (st2) {
                    last_stage_rev = cur_rev;
                    if (!send_all(s, "event: stage\ndata: ", 19) || !send_all(s, st2, (int)strlen(st2)) || !send_all(s, "\n\n", 2)) {
                        free(st2); break;
                    }
                    free(st2);
                }
            }
        } else if (GetTickCount64() - last_hb > 3000ULL) {
            const char *hb = "event: heartbeat\ndata: {\"connected\":false}\n\n";
            if (!send_all(s, hb, (int)strlen(hb))) break;
            last_hb = GetTickCount64();
        }
        Sleep(50);
    }
    free(last_live);
}

/* ---------- Per-Connection HTTP Router ---------- */

static DWORD WINAPI client_thread(LPVOID param) {
    SOCKET s = (SOCKET)(ULONG_PTR)param;
    DWORD timeout = 8000;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof(timeout));

    size_t cap = 65536, used = 0;
    char *buf = (char *)malloc(cap);
    if (!buf) { closesocket(s); return 0; }

    char *hdr_end = NULL;
    size_t content_len = 0;
    int verdict = REQ_REFUSED, local = 0;
    while (used + 1 < cap) {
        int n = recv(s, buf + used, (int)(cap - used - 1), 0);
        if (n <= 0) break;
        used += (size_t)n;
        buf[used] = '\0';
        if (!hdr_end) {
            hdr_end = strstr(buf, "\r\n\r\n");
            if (hdr_end) {
                verdict = check_request(s, buf, hdr_end, &local);
                if (verdict != REQ_OK) break;   /* the body of a refused request is not even read */
                const char *cl = strstr(buf, "Content-Length:");
                if (!cl) cl = strstr(buf, "content-length:");
                if (cl && cl < hdr_end) content_len = (size_t)strtoul(cl + 15, NULL, 10);
                size_t need = (size_t)(hdr_end - buf) + 4 + content_len;
                if (need > 24 * 1024 * 1024) break;
                if (need + 1 > cap) {
                    cap = need + 1024;
                    char *nb = (char *)realloc(buf, cap);
                    if (!nb) break;
                    hdr_end = nb + (hdr_end - buf);
                    buf = nb;
                }
                if (used >= need) break;
            }
        } else {
            size_t need = (size_t)(hdr_end - buf) + 4 + content_len;
            if (used >= need) break;
        }
    }

    if (!hdr_end) { free(buf); closesocket(s); return 0; }
    if (verdict != REQ_OK) { send_refusal(s, verdict); free(buf); closesocket(s); return 0; }

    char method[16] = {0}, raw_url[512] = {0};
    if (sscanf(buf, "%15s %511s", method, raw_url) != 2) { free(buf); closesocket(s); return 0; }
    char *query = strchr(raw_url, '?');
    if (query) { *query = '\0'; query++; }

    char *body = hdr_end + 4;
    size_t body_len = (used > (size_t)(body - buf)) ? (used - (size_t)(body - buf)) : 0;

    if (strcmp(raw_url, "/api/events") == 0) {
        free(buf); handle_sse(s); closesocket(s); return 0;
    }

    if (strcmp(raw_url, "/api/info") == 0) {
        char ip[64], key[16] = {0}, esc_dir[MAX_PATH_BUF * 2], resp[2048];
        get_lan_ip(ip, sizeof(ip));
        if (g_lan_code[0]) _snprintf(key, sizeof(key) - 1, "/?k=%s", g_lan_code);
        json_escape_str(g_studio_dir, esc_dir, sizeof(esc_dir));
        int rlen = _snprintf(resp, sizeof(resp) - 1,
            "{\"version\":\"%s\",\"port\":%d,\"lanUrl\":\"http://%s:%d%s\",\"localUrl\":\"http://127.0.0.1:%d\",\"studioDir\":\"%s\",\"gapless\":true}",
            STUDIO_VERSION, STUDIO_PORT, ip, STUDIO_PORT, key, STUDIO_PORT, esc_dir);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/window/style") == 0 && strcmp(method, "GET") == 0) {
        char resp[128];
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"topmost\":%s,\"opacity\":%ld}",
                             g_win_topmost ? "true" : "false", (long)g_win_opacity);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/window/style") == 0 && strcmp(method, "POST") == 0) {
        int tm = (int)g_win_topmost;
        int op = (int)g_win_opacity;
        int apply_ico = 1;
        extract_json_bool(body, "topmost", &tm);
        extract_json_int(body, "opacity", &op);
        extract_json_bool(body, "applyIcon", &apply_ico);
        int ok = apply_studio_window_style(tm, op, apply_ico);
        char resp[160];
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":%s,\"topmost\":%s,\"opacity\":%ld}",
                             ok ? "true" : "false", g_win_topmost ? "true" : "false", (long)g_win_opacity);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/prefs") == 0 && strcmp(method, "GET") == 0) {
        size_t plen = 0;
        char *praw = read_entire_file(g_prefs_file, &plen);
        if (praw && plen >= 2 && praw[0] == '{') {
            send_response(s, 200, "OK", "application/json; charset=utf-8", praw, plen);
        } else {
            const char *def = "{\"hud_badge_pos\":\"bl\",\"topmost\":false,\"opacity\":100}";
            send_response(s, 200, "OK", "application/json; charset=utf-8", def, strlen(def));
        }
        free(praw);

    } else if (strcmp(raw_url, "/api/prefs") == 0 && strcmp(method, "POST") == 0) {
        int ok = (body_len >= 2 && body[0] == '{') ? write_entire_file(g_prefs_file, body, body_len) : 0;
        const char *resp = ok ? "{\"ok\":true}" : "{\"ok\":false}";
        send_response(s, ok ? 200 : 400, ok ? "OK" : "Bad Request", "application/json; charset=utf-8", resp, strlen(resp));

    } else if (strcmp(raw_url, "/api/open_folder") == 0 && strcmp(method, "POST") == 0) {
        char target[64] = {0}, pack[128] = {0}, dir[MAX_PATH_BUF];
        parse_query_param(query, "target", target, sizeof(target));
        parse_query_param(query, "pack", pack, sizeof(pack));
        if (strcmp(target, "voicepacks") == 0 && pack[0]) {
            char spack[128]; sanitize_id(pack, spack, sizeof(spack));
            _snprintf(dir, sizeof(dir) - 1, "%s\\%s", g_packs_dir, spack);
            ensure_dir_a(dir);
        } else if (strcmp(target, "voicepacks") == 0) {
            strncpy(dir, g_packs_dir, sizeof(dir) - 1);
        } else if (strcmp(target, "lang") == 0) {
            strncpy(dir, g_lang_dir, sizeof(dir) - 1);
            ensure_dir_a(dir);
        } else {
            strncpy(dir, g_studio_dir, sizeof(dir) - 1);
        }
        ShellExecuteA(NULL, "open", dir, NULL, NULL, SW_SHOWNORMAL);
        const char *ok = "{\"ok\":true}";
        send_response(s, 200, "OK", "application/json; charset=utf-8", ok, strlen(ok));

    } else if (strcmp(raw_url, "/api/stage") == 0) {
        char *st = build_stage_with_profiles();
        if (st) { send_response(s, 200, "OK", "application/json; charset=utf-8", st, strlen(st)); free(st); }
        else { const char *e = "{\"empty\":true}"; send_response(s, 200, "OK", "application/json; charset=utf-8", e, strlen(e)); }

    } else if (strcmp(raw_url, "/api/profiles") == 0 && strcmp(method, "GET") == 0) {
        char tbl[256] = {0}, profs[4096], resp[4200];
        parse_query_param(query, "table", tbl, sizeof(tbl));
        build_profiles_json(tbl, profs, sizeof(profs));
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"profiles\":%s}", profs);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/profiles") == 0 && strcmp(method, "DELETE") == 0) {
        char tbl[256] = {0}, name[256] = {0};
        parse_query_param(query, "table", tbl, sizeof(tbl));
        parse_query_param(query, "name", name, sizeof(name));
        if (tbl[0] && name[0] && _stricmp(name, "Stock") != 0) {
            char stbl[256], sname[256], fp[MAX_PATH_BUF];
            sanitize_id(tbl, stbl, sizeof(stbl)); sanitize_id(name, sname, sizeof(sname));
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s__%s.json", g_profiles_dir, stbl, sname);
            DeleteFileA(fp);
        }
        char profs[4096], resp[4200];
        build_profiles_json(tbl, profs, sizeof(profs));
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":true,\"profiles\":%s}", profs);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/cmd") == 0 && strcmp(method, "POST") == 0) {
        LONG seq = write_command_json(body, body_len);
        char resp[64];
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":true,\"seq\":%ld}", (long)seq);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/buttons") == 0 && strcmp(method, "GET") == 0) {
        char resp[4096];
        btn_json(resp, sizeof(resp));
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp));

    } else if (strcmp(raw_url, "/api/buttons") == 0 && strcmp(method, "DELETE") == 0) {
        char name[32] = {0};
        parse_query_param(query, "action", name, sizeof(name));
        int a = btn_action(name);
        if (a >= 0) btn_clear(a);
        const char *resp = a >= 0 ? "{\"ok\":true}" : "{\"ok\":false}";
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp));

    } else if (strcmp(raw_url, "/api/buttons/learn") == 0 && strcmp(method, "POST") == 0) {
        char name[32] = {0}, resp[64];
        parse_query_param(query, "action", name, sizeof(name));
        int a = btn_action(name);
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"result\":\"%s\"}", a >= 0 ? btn_learn(a) : "error");
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/buttons/cancel") == 0 && strcmp(method, "POST") == 0) {
        InterlockedExchange(&g_btn_learn_cancel, 1);
        send_response(s, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}", 11);

    } else if (strcmp(raw_url, "/api/audio/devices") == 0) {
        char resp[8192];
        build_audio_devices_json(resp, sizeof(resp));
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp));

    } else if (strcmp(raw_url, "/api/rec/devices") == 0) {
        char resp[8192];
        build_rec_devices_json(resp, sizeof(resp));
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp));

    } else if (strcmp(raw_url, "/api/rec/test") == 0 && strcmp(method, "POST") == 0) {
        char err[160] = {0}, resp[256];
        int ok = 0;
        if (local) ok = rec_test("Segnalibro_0_0", err, sizeof(err));
        else strcpy(err, "the microphone test works only on the PC");   /* nobody listens to the room from another device */
        int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":%s,\"id\":\"Segnalibro_0_0\",\"error\":\"%s\"}", ok ? "true" : "false", ok ? "" : err);
        send_response(s, 200, "OK", "application/json; charset=utf-8", resp, (size_t)rlen);

    } else if (strcmp(raw_url, "/api/audio/list") == 0) {
        char *resp = build_audio_list_json_alloc();
        if (resp) {
            send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp));
            free(resp);
        }

    } else if (strcmp(raw_url, "/api/audio/upload") == 0 && strcmp(method, "POST") == 0) {
        char id[256] = {0}, sid[256], fp[MAX_PATH_BUF];
        parse_query_param(query, "id", id, sizeof(id));
        sanitize_id(id, sid, sizeof(sid));
        if (sid[0] && body_len >= 44) {
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s.wav", g_audio_dir, sid);
            int ok = write_entire_file(fp, body, body_len);
            char resp[320];
            int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":%s,\"id\":\"%s\",\"size\":%zu}", ok ? "true" : "false", sid, body_len);
            send_response(s, ok ? 200 : 500, ok ? "OK" : "Error", "application/json; charset=utf-8", resp, (size_t)rlen);
        } else {
            const char *e = "{\"ok\":false,\"error\":\"invalid wav or id\"}";
            send_response(s, 400, "Bad Request", "application/json; charset=utf-8", e, strlen(e));
        }

    } else if (strcmp(raw_url, "/api/audio/file") == 0 && strcmp(method, "GET") == 0) {
        char ref[320] = {0}, fp[MAX_PATH_BUF];
        parse_query_param(query, "ref", ref, sizeof(ref));
        if (!ref[0]) parse_query_param(query, "id", ref, sizeof(ref));
        if (resolve_audio_ref(ref, fp, sizeof(fp))) {
            size_t flen = 0; char *fdata = read_entire_file(fp, &flen);
            if (fdata) { send_response(s, 200, "OK", "audio/wav", fdata, flen); free(fdata); }
            else send_response(s, 404, "Not Found", "text/plain", "Not Found", 9);
        } else {
            send_response(s, 404, "Not Found", "text/plain", "Not Found", 9);
        }

    } else if (strcmp(raw_url, "/api/audio/file") == 0 && strcmp(method, "DELETE") == 0) {
        char id[256] = {0}, sid[256], fp[MAX_PATH_BUF];
        parse_query_param(query, "id", id, sizeof(id));
        sanitize_id(id, sid, sizeof(sid));
        if (sid[0]) { _snprintf(fp, sizeof(fp) - 1, "%s\\%s.wav", g_audio_dir, sid); DeleteFileA(fp); }
        const char *ok = "{\"ok\":true}";
        send_response(s, 200, "OK", "application/json; charset=utf-8", ok, strlen(ok));

    } else if (strcmp(raw_url, "/api/audio/play") == 0 && strcmp(method, "POST") == 0) {
        if (strstr(body, "\"stop\":true")) {
            audio_clear_queue();
        } else {
            if (strstr(body, "\"interrupt\":true")) audio_clear_queue();
            float vol = g_default_volume;
            const char *vp = strstr(body, "\"volume\"");
            if (vp) { vp = strchr(vp, ':'); if (vp) { vol = (float)atof(vp + 1); g_default_volume = vol; } }
            int dev = g_default_device_id;
            const char *dp = strstr(body, "\"deviceId\"");
            if (dp) { dp = strchr(dp, ':'); if (dp) { dev = atoi(dp + 1); g_default_device_id = dev; } }

            const char *cp = strstr(body, "\"clips\"");
            if (cp) {
                cp = strchr(cp, '[');
                if (cp) {
                    cp++;
                    while (*cp && *cp != ']') {
                        const char *q1 = strchr(cp, '"'); if (!q1) break;
                        const char *q2 = strchr(q1 + 1, '"'); if (!q2) break;
                        char ref[320] = {0}; size_t rlen = (size_t)(q2 - (q1 + 1));
                        if (rlen >= sizeof(ref)) rlen = sizeof(ref) - 1;
                        memcpy(ref, q1 + 1, rlen);
                        char resolved[MAX_PATH_BUF];
                        if (resolve_audio_ref(ref, resolved, sizeof(resolved))) {
                            audio_enqueue_path(resolved, vol, dev);
                        }
                        cp = q2 + 1;
                    }
                }
            }
        }
        const char *ok = "{\"ok\":true}";
        send_response(s, 200, "OK", "application/json; charset=utf-8", ok, strlen(ok));

    } else if (strcmp(raw_url, "/api/lang") == 0 && strcmp(method, "GET") == 0) {
        char *resp = build_lang_json_alloc();
        if (resp) { send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp)); free(resp); }

    } else if (strcmp(raw_url, "/api/lang/file") == 0 && strcmp(method, "GET") == 0) {
        char id[64] = {0}, fp[MAX_PATH_BUF];
        parse_query_param(query, "id", id, sizeof(id));
        size_t flen = 0;
        char *fdata = NULL;
        if (valid_lang_id(id)) {
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s.json", g_lang_dir, id);
            fp[sizeof(fp) - 1] = '\0';
            fdata = read_entire_file(fp, &flen);
        }
        if (fdata) { send_response(s, 200, "OK", "application/json; charset=utf-8", fdata, flen); free(fdata); }
        else send_response(s, 404, "Not Found", "text/plain", "Not Found", 9);

    } else if (strcmp(raw_url, "/api/voicepacks") == 0 && strcmp(method, "GET") == 0) {        char *resp = build_voicepacks_json_alloc();
        if (resp) { send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp)); free(resp); }

    } else if (strcmp(raw_url, "/api/voicepacks/pack") == 0 && strcmp(method, "GET") == 0) {
        char name[128] = {0};
        parse_query_param(query, "name", name, sizeof(name));
        char *resp = build_pack_detail_json_alloc(name);
        if (resp) { send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp)); free(resp); }

    } else if (strcmp(raw_url, "/api/voicepacks/pack") == 0 && strcmp(method, "DELETE") == 0) {
        char name[128] = {0};
        parse_query_param(query, "name", name, sizeof(name));
        delete_voicepack_dir(name);
        char *resp = build_voicepacks_json_alloc();
        if (resp) { send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp)); free(resp); }

    } else if (strcmp(raw_url, "/api/voicepacks/create") == 0 && strcmp(method, "POST") == 0) {
        char name[128] = {0}, sname[128], pdir[MAX_PATH_BUF];
        extract_json_str(body, "name", name, sizeof(name));
        sanitize_id(name, sname, sizeof(sname));
        if (sname[0]) {
            _snprintf(pdir, sizeof(pdir) - 1, "%s\\%s", g_packs_dir, sname);
            ensure_dir_a(pdir);
            char mpath[MAX_PATH_BUF];
            _snprintf(mpath, sizeof(mpath) - 1, "%s\\pack.json", pdir);
            if (GetFileAttributesA(mpath) == INVALID_FILE_ATTRIBUTES) {
                char defm[512];
                _snprintf(defm, sizeof(defm) - 1,
                    "{\"format\":1,\"name\":\"%s\",\"author\":\"\",\"description\":\"\",\"categories\":[\"Personalizzati\"],\"tokens\":{}}", sname);
                write_entire_file(mpath, defm, strlen(defm));
            }
        }
        char *resp = build_voicepacks_json_alloc();
        if (resp) { send_response(s, 200, "OK", "application/json; charset=utf-8", resp, strlen(resp)); free(resp); }

    } else if (strcmp(raw_url, "/api/voicepacks/save") == 0 && strcmp(method, "POST") == 0) {
        char pack[128] = {0}, tok[160] = {0}, spack[128], stok[160], pdir[MAX_PATH_BUF], fp[MAX_PATH_BUF];
        parse_query_param(query, "pack", pack, sizeof(pack));
        parse_query_param(query, "token", tok, sizeof(tok));
        sanitize_id(pack, spack, sizeof(spack));
        sanitize_id(tok, stok, sizeof(stok));
        if (spack[0] && stok[0] && body_len >= 44) {
            _snprintf(pdir, sizeof(pdir) - 1, "%s\\%s", g_packs_dir, spack);
            ensure_dir_a(pdir);
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s.wav", pdir, stok);
            int ok = write_entire_file(fp, body, body_len);
            char resp[320];
            int rlen = _snprintf(resp, sizeof(resp) - 1, "{\"ok\":%s,\"pack\":\"%s\",\"token\":\"%s\",\"size\":%zu}",
                                 ok ? "true" : "false", spack, stok, body_len);
            send_response(s, ok ? 200 : 500, ok ? "OK" : "Error", "application/json; charset=utf-8", resp, (size_t)rlen);
        } else {
            const char *e = "{\"ok\":false}";
            send_response(s, 400, "Bad Request", "application/json; charset=utf-8", e, strlen(e));
        }

    } else if (strcmp(raw_url, "/api/voicepacks/token") == 0 && strcmp(method, "DELETE") == 0) {
        char pack[128] = {0}, tok[160] = {0}, spack[128], stok[160], fp[MAX_PATH_BUF];
        parse_query_param(query, "pack", pack, sizeof(pack));
        parse_query_param(query, "token", tok, sizeof(tok));
        sanitize_id(pack, spack, sizeof(spack));
        sanitize_id(tok, stok, sizeof(stok));
        if (spack[0] && stok[0]) {
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s\\%s.wav", g_packs_dir, spack, stok);
            DeleteFileA(fp);
        }
        const char *ok = "{\"ok\":true}";
        send_response(s, 200, "OK", "application/json; charset=utf-8", ok, strlen(ok));

    } else if (strcmp(raw_url, "/api/voicepacks/manifest") == 0 && strcmp(method, "POST") == 0) {
        char pack[128] = {0}, spack[128], pdir[MAX_PATH_BUF], mpath[MAX_PATH_BUF];
        parse_query_param(query, "pack", pack, sizeof(pack));
        sanitize_id(pack, spack, sizeof(spack));
        if (spack[0] && body_len >= 2 && body[0] == '{') {
            _snprintf(pdir, sizeof(pdir) - 1, "%s\\%s", g_packs_dir, spack);
            ensure_dir_a(pdir);
            _snprintf(mpath, sizeof(mpath) - 1, "%s\\pack.json", pdir);
            int ok = write_entire_file(mpath, body, body_len);
            const char *resp = ok ? "{\"ok\":true}" : "{\"ok\":false}";
            send_response(s, ok ? 200 : 500, ok ? "OK" : "Error", "application/json; charset=utf-8", resp, strlen(resp));
        } else {
            const char *e = "{\"ok\":false}";
            send_response(s, 400, "Bad Request", "application/json; charset=utf-8", e, strlen(e));
        }

    } else if (strcmp(raw_url, "/api/voicepacks/file") == 0 && strcmp(method, "GET") == 0) {
        char pack[128] = {0}, tok[160] = {0}, spack[128], stok[160], fp[MAX_PATH_BUF];
        parse_query_param(query, "pack", pack, sizeof(pack));
        parse_query_param(query, "token", tok, sizeof(tok));
        sanitize_id(pack, spack, sizeof(spack));
        sanitize_id(tok, stok, sizeof(stok));
        if (spack[0] && stok[0]) {
            _snprintf(fp, sizeof(fp) - 1, "%s\\%s\\%s.wav", g_packs_dir, spack, stok);
            size_t flen = 0; char *fdata = read_entire_file(fp, &flen);
            if (fdata) { send_response(s, 200, "OK", "audio/wav", fdata, flen); free(fdata); }
            else send_response(s, 404, "Not Found", "text/plain", "Not Found", 9);
        } else {
            send_response(s, 400, "Bad Request", "text/plain", "Bad Request", 11);
        }

    } else {
        /* Static files from <ModRoot>\web\ */
        const char *rel = (strcmp(raw_url, "/") == 0) ? "index.html" : (raw_url[0] == '/' ? raw_url + 1 : raw_url);
        if (strstr(rel, "..") || strchr(rel, '\\')) {
            send_response(s, 403, "Forbidden", "text/plain", "Forbidden", 9);
        } else {
            char fpath[MAX_PATH_BUF];
            _snprintf(fpath, sizeof(fpath) - 1, "%s\\%s", g_web_dir, rel);
            for (char *q = fpath; *q; q++) if (*q == '/') *q = '\\';
            size_t flen = 0; char *fdata = read_entire_file(fpath, &flen);
            if (fdata) { send_response(s, 200, "OK", mime_for_path(fpath), fdata, flen); free(fdata); }
            else send_response(s, 404, "Not Found", "text/plain", "Not Found", 9);
        }
    }

    free(buf);
    closesocket(s);
    return 0;
}

/* ---------- Main Server Thread ---------- */

static DWORD WINAPI server_thread(LPVOID unused) {
    (void)unused;
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { InterlockedExchange(&g_running, 0); return 0; }

    SOCKET ls = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (ls == INVALID_SOCKET) { WSACleanup(); InterlockedExchange(&g_running, 0); return 0; }
    int opt = 1;
    setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, (const char *)&opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(STUDIO_PORT);

    if (bind(ls, (struct sockaddr *)&addr, sizeof(addr)) != 0 || listen(ls, 24) != 0) {
        closesocket(ls); WSACleanup(); InterlockedExchange(&g_running, 0); return 0;
    }

    g_listen_sock = ls;
    while (g_running) {
        SOCKET cs = accept(ls, NULL, NULL);
        if (cs == INVALID_SOCKET) { if (!g_running) break; Sleep(10); continue; }
        HANDLE h = CreateThread(NULL, 0, client_thread, (LPVOID)(ULONG_PTR)cs, 0, NULL);
        if (h) CloseHandle(h); else closesocket(cs);
    }

    closesocket(ls);
    g_listen_sock = INVALID_SOCKET;
    WSACleanup();
    return 0;
}

static void start_internal(void) {
    prepare_data_dir();
    if (InterlockedCompareExchange(&g_running, 1, 0) == 0) {
        g_audio_event = CreateEventA(NULL, FALSE, FALSE, NULL);
        HANDLE h1 = CreateThread(NULL, 0, server_thread, NULL, 0, NULL);
        if (h1) CloseHandle(h1);
        HANDLE h2 = CreateThread(NULL, 0, audio_worker_thread, NULL, 0, NULL);
        if (h2) CloseHandle(h2);
        btn_load();
        HANDLE h3 = CreateThread(NULL, 0, buttons_thread, NULL, 0, NULL);
        if (h3) CloseHandle(h3);
    }
}

__declspec(dllexport) int studio_v05_start(void *L) {
    (void)L;
    start_internal();
    return 0;
}

__declspec(dllexport) int studio_v05_rec_start(void *L) {
    (void)L;
    char fp[MAX_PATH_BUF], name[200] = {0};
    _snprintf(fp, sizeof(fp) - 1, "%s\\rec_name.txt", g_ipc_dir);
    char *raw = read_entire_file(fp, NULL);
    if (raw) sanitize_id(raw, name, sizeof(name));
    free(raw);
    if (!rec_start(name)) rec_fail("the previous recording is still running");
    return 0;
}

__declspec(dllexport) int studio_v05_rec_stop(void *L) {
    (void)L;
    InterlockedExchange(&g_rec_stop, 1);
    return 0;
}

__declspec(dllexport) int studio_v05_btn_bookmark(void *L) { (void)L; return btn_take(0); }
__declspec(dllexport) int studio_v05_btn_voice(void *L)    { (void)L; return btn_take(1); }
__declspec(dllexport) int studio_v05_btn_dellast(void *L)  { (void)L; return btn_take(2); }
__declspec(dllexport) int studio_v05_btn_bar(void *L)      { (void)L; return btn_take(3); }

__declspec(dllexport) int studio_v05_open_window(void *L) {
    (void)L;
    start_internal();

    /* If Studio window is already open, bring it to foreground + refresh icon! */
    HWND existing = find_studio_window();
    if (existing) {
        ShowWindow(existing, SW_RESTORE);
        SetForegroundWindow(existing);
        apply_studio_window_icon(existing);
        return 0;
    }

    const char *candidates[2] = {
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
    };
    const char *edge = NULL;
    for (int i = 0; i < 2; i++) {
        if (GetFileAttributesA(candidates[i]) != INVALID_FILE_ATTRIBUTES) { edge = candidates[i]; break; }
    }
    if (edge) {
        char cmdline[2048];
        _snprintf(cmdline, sizeof(cmdline) - 1,
            "\"%s\" --app=http://127.0.0.1:%d --user-data-dir=\"%s\\edge-profile\" --window-size=1560,940",
            edge, STUDIO_PORT, g_studio_dir);
        STARTUPINFOA si; PROCESS_INFORMATION pi;
        memset(&si, 0, sizeof(si)); si.cb = sizeof(si);
        memset(&pi, 0, sizeof(pi));
        if (CreateProcessA(edge, cmdline, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
            CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
            HANDLE hw = CreateThread(NULL, 0, window_icon_watcher_thread, NULL, 0, NULL);
            if (hw) CloseHandle(hw);
            return 0;
        }
    }
    char url[128]; _snprintf(url, sizeof(url) - 1, "http://127.0.0.1:%d", STUDIO_PORT);
    ShellExecuteA(NULL, "open", url, NULL, NULL, SW_SHOWNORMAL);
    return 0;
}

BOOL WINAPI DllMain(HINSTANCE hinst, DWORD reason, LPVOID reserved) {
    (void)reserved;
    if (reason == DLL_PROCESS_ATTACH) {
        g_hModule = hinst;
        DisableThreadLibraryCalls(hinst);
        InitializeCriticalSection(&g_cmd_cs);
        InitializeCriticalSection(&g_audio_cs);
        InitializeCriticalSection(&g_btn_cs);
        init_paths();
    } else if (reason == DLL_PROCESS_DETACH) {
        InterlockedExchange(&g_running, 0);
        InterlockedExchange(&g_audio_stop_flag, 1);
        if (g_audio_event) SetEvent(g_audio_event);
        if (g_listen_sock != INVALID_SOCKET) { closesocket(g_listen_sock); g_listen_sock = INVALID_SOCKET; }
    }
    return TRUE;
}

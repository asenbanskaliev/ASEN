#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cwchar>
#include <string>
#include <string_view>
#include <mutex>
#include <vector>

namespace {
constexpr char token[] = "p04-roundtrip-82";
constexpr char ready[] = "P04-CHILD-READY";
constexpr char response[] = "P04-CHILD-READ:p04-roundtrip-82!";
constexpr DWORD childExit = 73;
constexpr DWORD probeFailureExit = 74;

[[noreturn]] void fail(const char* operation, unsigned long result) {
    std::fprintf(stderr, "P04 %s: %lu\n", operation, result);
    std::fflush(stderr);
    // The private, non-inherited job handle closes even on abrupt process exit.
    ExitProcess(1);
}

void check(BOOL ok, const char* operation) {
    if (!ok) fail(operation, GetLastError());
}

HANDLE openConsoleDevice(const wchar_t* device, const char* operation) {
    const HANDLE handle = CreateFileW(device, GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
    check(handle != INVALID_HANDLE_VALUE, operation);
    DWORD mode = 0;
    check(GetConsoleMode(handle, &mode), operation);
    return handle;
}

void consoleWrite(HANDLE output, std::string_view text) {
    const auto size = static_cast<DWORD>(text.size());
    DWORD written = 0;
    check(WriteConsoleA(output, text.data(), size, &written, nullptr), "WriteConsoleA");
    if (written != size) fail("short console write", written);
}

std::string readLine(HANDLE input) {
    char line[64]{};
    DWORD length = 0;
    check(ReadConsoleA(input, line, static_cast<DWORD>(sizeof(line)), &length, nullptr),
          "ReadConsoleA");
    return std::string(line, length);
}

int syntheticChild() {
    // Standard streams may be redirected by the CI host. Use the console
    // attached at process creation, never a redirected pipe or another console.
    const HANDLE input = openConsoleDevice(L"CONIN$", "open attached console input");
    const HANDLE output = openConsoleDevice(L"CONOUT$", "open attached console output");
    check(SetConsoleMode(input, ENABLE_LINE_INPUT | ENABLE_PROCESSED_INPUT), "SetConsoleMode");
    consoleWrite(output, std::string(ready) + "\r\n");
    const std::string line = readLine(input);
    if (line != std::string(token) + "\r\n") fail("wrong console input", 0);
    consoleWrite(output, "P04-CHILD-READ:" + line.substr(0, line.size() - 2) + "!\r\n");
    // Stay alive until the supervisor has actually observed the response on the PTY.
    if (readLine(input) != "done\r\n") fail("wrong console acknowledgement", 0);
    check(CloseHandle(output), "close child console output");
    check(CloseHandle(input), "close child console input");
    return static_cast<int>(childExit);
}

// El puente entrega al supervisor un handle exacto de Pi, antes de reanudarlo.
// El mapping privado de este ensayo no se hereda por Pi. El valor publicado
// pertenece a la tabla de handles del supervisor, no es un PID reutilizable.
struct NativeProcessSlot { PVOID volatile process; };
std::wstring nativeMappingName(DWORD supervisorPid) {
    return L"Local\\ASEN-P04-NativeProcess-" + std::to_wstring(supervisorPid);
}
int nativeConsoleChild(DWORD supervisorPid) {
    const HANDLE mapping = OpenFileMappingW(FILE_MAP_WRITE, FALSE, nativeMappingName(supervisorPid).c_str());
    check(mapping != nullptr, "open native process mapping");
    const auto slot = static_cast<NativeProcessSlot*>(MapViewOfFile(mapping, FILE_MAP_WRITE, 0, 0, sizeof(NativeProcessSlot)));
    check(slot != nullptr, "map native process slot");
    const HANDLE supervisor = OpenProcess(PROCESS_DUP_HANDLE, FALSE, supervisorPid);
    check(supervisor != nullptr, "open exact supervisor");
    const bool earlyExitControl = GetEnvironmentVariableW(L"P04_NATIVE_EARLY_EXIT_CONTROL", nullptr, 0) != 0;
    if (earlyExitControl) check(SetEnvironmentVariableW(L"P04_NATIVE_EARLY_EXIT_CONTROL", nullptr), "clear early exit control");
    const HANDLE input = openConsoleDevice(L"CONIN$", "native console input");
    const HANDLE output = openConsoleDevice(L"CONOUT$", "native console output");
    check(SetHandleInformation(input, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT), "inherit console input");
    check(SetHandleInformation(output, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT), "inherit console output");
    wchar_t app[32768]{}, command[32768]{};
    const DWORD capacity = 32768;
    const DWORD appLength = GetEnvironmentVariableW(L"P04_NATIVE_EXE", app, capacity);
    const DWORD commandLength = GetEnvironmentVariableW(L"P04_NATIVE_COMMAND", command, capacity);
    if (!appLength || appLength >= capacity || !commandLength || commandLength >= capacity)
        fail("native fixture command missing or oversized", 0);
    check(SetEnvironmentVariableW(L"P04_NATIVE_EXE", nullptr), "remove native app environment");
    check(SetEnvironmentVariableW(L"P04_NATIVE_COMMAND", nullptr), "remove native command environment");
    SIZE_T bytes = 0;
    if (InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes) ||
        GetLastError() != ERROR_INSUFFICIENT_BUFFER || bytes == 0)
        fail("native child attribute sizing", GetLastError());
    const auto attrs = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(LocalAlloc(LMEM_FIXED, bytes));
    check(attrs != nullptr, "allocate native child attributes");
    check(InitializeProcThreadAttributeList(attrs, 1, 0, &bytes), "initialize native child attributes");
    HANDLE handles[] = {input, output};
    check(UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles,
                                    sizeof(handles), nullptr, nullptr), "restrict inherited console handles");
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = static_cast<DWORD>(sizeof(startup));
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input;
    startup.StartupInfo.hStdOutput = output;
    startup.StartupInfo.hStdError = output;
    startup.lpAttributeList = attrs;
    PROCESS_INFORMATION child{};
    // Sin CREATE_BREAKAWAY_FROM_JOB: Pi hereda el Job y la consola del puente.
    check(CreateProcessW(app, command, nullptr, nullptr, TRUE, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED,
                         nullptr, nullptr, &startup.StartupInfo, &child), "launch Pi with console handles");
    DeleteProcThreadAttributeList(attrs);
    LocalFree(attrs);
    HANDLE remotePi{};
    check(DuplicateHandle(GetCurrentProcess(), child.hProcess, supervisor, &remotePi,
                          SYNCHRONIZE | PROCESS_QUERY_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, 0), "duplicate exact Pi handle");
    if (InterlockedExchangePointer(&slot->process, remotePi) != nullptr) fail("native process already published", 0);
    check(UnmapViewOfFile(slot), "unmap bridge process slot");
    check(CloseHandle(mapping), "close bridge mapping");
    check(CloseHandle(supervisor), "close bridge supervisor handle");
    if (ResumeThread(child.hThread) != 1) fail("resume exact Pi process", GetLastError());
    check(CloseHandle(child.hThread), "close native thread");
    check(CloseHandle(input), "close bridge input");
    if (WaitForSingleObject(child.hProcess, INFINITE) != WAIT_OBJECT_0) fail("wait native Pi", GetLastError());
    DWORD code = 0;
    check(GetExitCodeProcess(child.hProcess, &code), "native Pi exit");
    check(CloseHandle(child.hProcess), "close native Pi process");
    if (earlyExitControl) {
        // Control negativo determinista: Pi ya terminó y el puente sigue vivo.
        if (code != 1) fail("unexpected early exit control code", code);
        consoleWrite(output, "P04-REOPEN-VERIFIED\r\n");
        for (;;) Sleep(INFINITE);
    }
    check(CloseHandle(output), "close bridge output");
    ExitProcess(code);
}

// Pi 1.6.0 muestra el título y después las opciones Yes/No y las ayudas
// de navegación del selector. Una notificación con el título no basta.
// Renderizar el subconjunto de VT que usa el selector sin publicar su contenido.
std::string terminalText(const std::string& raw, size_t width, size_t height) {
    using Row = std::vector<std::string>;
    std::vector<Row> screen(height, Row(width));
    size_t x = 0, y = 0;
    bool pendingWrap = false;
    const auto nextRow = [&] {
        if (y + 1 < height) ++y;
        else {
            screen.erase(screen.begin());
            screen.emplace_back(width);
        }
    };
    const auto reset = [&] {
        screen.assign(height, Row(width));
        x = y = 0;
        pendingWrap = false;
    };
    const auto forward = [](size_t pos, size_t step, size_t limit) {
        return step >= limit - pos ? limit - 1 : pos + step;
    };
    const auto backward = [](size_t pos, size_t step) {
        return step > pos ? 0u : pos - step;
    };
    for (size_t i = 0; i < raw.size(); ++i) {
        const auto byte = static_cast<unsigned char>(raw[i]);
        if (byte != '\x1b') {
            if (byte == '\r') { x = 0; pendingWrap = false; }
            else if (byte == '\n') { nextRow(); pendingWrap = false; }
            else if (byte == '\b') { x = backward(x, 1); pendingWrap = false; }
            else if (byte == '\t') { x = forward(x, 8 - x % 8, width); pendingWrap = false; }
            else if (byte >= 0x20 && byte != 0x7f) {
                if (pendingWrap) { x = 0; nextRow(); pendingWrap = false; }
                const size_t first = i;
                // Una secuencia UTF-8 ocupa una celda en el texto del selector, incluida su flecha.
                while (i + 1 < raw.size() && (static_cast<unsigned char>(raw[i + 1]) & 0xc0) == 0x80) ++i;
                screen[y][x] = raw.substr(first, i - first + 1);
                if (x + 1 < width) ++x;
                else pendingWrap = true;
            }
            continue;
        }
        if (++i == raw.size()) break;
        if (raw[i] == '[') {
            const size_t parameters = i + 1;
            while (i + 1 < raw.size()) {
                const auto ch = static_cast<unsigned char>(raw[++i]);
                if (ch < 0x40 || ch > 0x7e) continue;
                const auto params = std::string_view(raw).substr(parameters, i - parameters);
                if ((ch == 'h' || ch == 'l') && params == "?1049") { reset(); break; }
                if (params.find_first_not_of("0123456789;") != std::string_view::npos) break;
                const auto number = [width, height](std::string_view part) {
                    size_t value = 0;
                    for (const char digit : part) {
                        value = value * 10 + static_cast<size_t>(digit - '0');
                        if (value >= width + height) return width + height;
                    }
                    return value;
                };
                const auto sep = params.find(';');
                const size_t first = number(params.substr(0, sep));
                const auto rest = sep == std::string_view::npos ? std::string_view{} : params.substr(sep + 1);
                const size_t second = number(rest.substr(0, rest.find(';')));
                const size_t n = first == 0 ? 1u : first;
                switch (ch) {
                case 'A': y = backward(y, n); break;
                case 'B': y = forward(y, n, height); break;
                case 'C': x = forward(x, n, width); break;
                case 'D': x = backward(x, n); break;
                case 'E': y = forward(y, n, height); x = 0; break;
                case 'F': y = backward(y, n); x = 0; break;
                case 'G': x = forward(0, n - 1, width); break;
                case 'd': y = forward(0, n - 1, height); break;
                case 'H':
                case 'f':
                    y = forward(0, n - 1, height);
                    x = forward(0, second == 0 ? 0u : second - 1, width);
                    break;
                case 'K':
                    if (first <= 2) {
                        const size_t from = first == 0 ? x : 0u;
                        const size_t to = first == 1 ? x + 1 : width;
                        for (size_t col = from; col < to; ++col) screen[y][col].clear();
                    }
                    break;
                case 'J':
                    if (first == 2 || first == 3) screen.assign(height, Row(width));
                    else if (first <= 1) {
                        for (size_t row = 0; row < height; ++row) {
                            if ((first == 0 && row < y) || (first == 1 && row > y)) continue;
                            const size_t from = row == y && first == 0 ? x : 0u;
                            const size_t to = row == y && first == 1 ? x + 1 : width;
                            for (size_t col = from; col < to; ++col) screen[row][col].clear();
                        }
                    }
                    break;
                case 'X': { // ECH clears cells but does not advance the cursor.
                    const size_t to = n >= width - x ? width : x + n;
                    for (size_t col = x; col < to; ++col) screen[y][col].clear();
                    break;
                }
                default: break; // SGR and other non-positioning CSI do not cancel pending wrap.
                }
                if (std::string_view("ABCDEFGdfHJKX").find(static_cast<char>(ch)) != std::string_view::npos) pendingWrap = false;
                break;
            }
        } else if (raw[i] == 'c') {
            reset(); // RIS: reinicio de la terminal.
        } else if (raw[i] == ']') {
            while (i + 1 < raw.size()) {
                if (raw[++i] == '\a') break;
                if (raw[i] == '\x1b' && i + 1 < raw.size() && raw[i + 1] == '\\') { ++i; break; }
            }
        }
    }
    std::string clean;
    for (const auto& row : screen) {
        size_t end = row.size();
        while (end && row[end - 1].empty()) --end;
        for (size_t col = 0; col < end; ++col) {
            if (row[col].empty()) clean += ' ';
            else clean += row[col];
        }
        clean += '\n';
    }
    return clean;
}
// Pi 1.6.0's selector shows a title/message, a spacer, exact option
// rows and a separate key-hint row. Long wrapped messages may use any
// number of rows in this viewport, but never cross a selector border.
constexpr unsigned approvedViewportColumns = 240, approvedViewportRows = 220;
constexpr unsigned dialogViewportColumns = 120, dialogViewportRows = 40;
constexpr std::string_view consentHints =
    "\xe2\x86\x91\xe2\x86\x93 navigate  enter select  escape/ctrl+c cancel";
constexpr std::string_view borderCell = "\xe2\x94\x80";
bool selectorBorder(std::string_view row) {
    if (row.size() < 12 * borderCell.size()) return false;
    while (row.substr(0, borderCell.size()) == borderCell) row.remove_prefix(borderCell.size());
    return row.empty();
}
enum class ConsentShape { absent, title, labels, hints, complete, rawTitle, partialTitle };
ConsentShape consentShape(const std::string& raw, const char* title, bool approvedTrial) {
    const auto clean = terminalText(raw, approvedTrial ? approvedViewportColumns : dialogViewportColumns,
                                    approvedTrial ? approvedViewportRows : dialogViewportRows);
    std::vector<std::string_view> rows;
    const std::string_view view(clean);
    for (size_t start = 0, end; (end = view.find('\n', start)) != std::string_view::npos; start = end + 1) {
        auto row = view.substr(start, end - start);
        const auto first = row.find_first_not_of(' ');
        if (first == std::string_view::npos) row = {};
        else row = row.substr(first, row.find_last_not_of(' ') - first + 1);
        rows.push_back(row);
    }
    for (size_t i = rows.size(); i-- > 0;) {
        if (rows[i] != title) continue;
        auto shape = ConsentShape::title;
        // A prompt may itself contain blank rows. Search for the contiguous
        // option-and-hint layout only before the next visible border.
        for (size_t j = i + 1; j + 4 < rows.size() && !selectorBorder(rows[j]); ++j) {
            if (!rows[j].empty() || rows[j + 1] != "\xe2\x86\x92 Yes" || rows[j + 2] != "No") continue;
            shape = ConsentShape::labels;
            if (!rows[j + 3].empty() || rows[j + 4] != consentHints) continue;
            if (i < 2 || !rows[i - 1].empty() || !selectorBorder(rows[i - 2])) return ConsentShape::hints;
            // Do not mistake unrelated output with matching labels for the
            // real Pi component. Require both framing borders and spacers.
            return j + 6 < rows.size() && rows[j + 5].empty() && selectorBorder(rows[j + 6])
                ? ConsentShape::complete : ConsentShape::hints;
        }
        return shape;
    }
    // Keep diagnostics non-authoritative; fragments never trigger a consent.
    for (const auto row : rows)
        if (row.find(title) != std::string_view::npos) return ConsentShape::partialTitle;
    return raw.find(title) == std::string::npos ? ConsentShape::absent : ConsentShape::rawTitle;
}
bool consentRendered(const std::string& raw, const char* title, bool approvedTrial = false) {
    return consentShape(raw, title, approvedTrial) == ConsentShape::complete;
}
bool notificationRendered(const std::string& raw, std::string_view title) {
    const auto viewport = terminalText(raw, dialogViewportColumns, dialogViewportRows);
    return viewport.find(title) != std::string::npos && viewport.find("P04-NOTIFICATION-ONLY") != std::string::npos;
}
struct Output {
    HANDLE pipe{};
    HANDLE readyEvent{};
    HANDLE responseEvent{};
    HANDLE secondConsent{}, writerConsent{}, activeWriters{};
    bool approvedTrial{};
    bool nativeConsent{};
    bool notificationOnly{};
    bool renderedConsent{};
    bool renderedNotification{};
    std::atomic<ConsentShape> firstShape{ConsentShape::absent}, secondShape{ConsentShape::absent}, writerShape{ConsentShape::absent};
    DWORD end{};
    bool overflow{};
    const char* readyMarker = ready;
    const char* responseMarker = response;
    std::string bytes;
    std::mutex viewport;
};

DWORD WINAPI drain(void* context) {
    auto& out = *static_cast<Output*>(context);
    char chunk[4096];
    bool seenReady = false;
    bool seenResponse = false, seenSecond = false, seenWriter = false, seenActive = false;
    for (;;) {
        DWORD count = 0;
        if (!ReadFile(out.pipe, chunk, static_cast<DWORD>(sizeof(chunk)), &count, nullptr)) {
            out.end = GetLastError();
            return 0;
        }
        if (count == 0) continue; // A zero-byte pipe write is not EOF.
        const std::lock_guard<std::mutex> viewportLock(out.viewport);
        if (out.bytes.size() + count > (out.approvedTrial ? 524288u : 65536u)) out.overflow = true;
        if (out.overflow) continue; // Keep draining so ClosePseudoConsole cannot deadlock on output.
        out.bytes.append(chunk, count);
        if (!seenReady && out.bytes.find(out.readyMarker) != std::string::npos) {
            check(SetEvent(out.readyEvent), "ready event");
            seenReady = true;
        }
        if (out.nativeConsent && !out.renderedConsent) {
            const auto shape = consentShape(out.bytes, out.responseMarker, out.approvedTrial);
            out.firstShape.store(shape);
            if (shape == ConsentShape::complete) out.renderedConsent = true;
        }
        if (out.notificationOnly && !out.renderedNotification && notificationRendered(out.bytes, out.responseMarker))
            out.renderedNotification = true;
        const bool observedResponse = out.notificationOnly
            ? out.renderedNotification
            : out.nativeConsent ? out.renderedConsent : out.bytes.find(out.responseMarker) != std::string::npos;
        if (!seenResponse && observedResponse) {
            check(SetEvent(out.responseEvent), "response event");
            seenResponse = true;
        }
        if (out.approvedTrial) {
            const auto inspect = [&](const char* title, HANDLE event, bool& seen, std::atomic<ConsentShape>& witness) {
                if (seen) return;
                const auto shape = consentShape(out.bytes, title, true);
                witness.store(shape);
                if (shape == ConsentShape::complete) { check(SetEvent(event), "rendered approved-trial selector"); seen = true; }
            };
            inspect("Preparar sesiones hijas Pi sin iniciar modelos?", out.secondConsent, seenSecond, out.secondShape);
            inspect("Autorizar las dos escrituras ODD exactas de este lote?", out.writerConsent, seenWriter, out.writerShape);
            if (!seenActive && out.bytes.find("P04-APPROVED-ROOTS-ACTIVE") != std::string::npos) { check(SetEvent(out.activeWriters), "active roots"); seenActive = true; }
        }
    }
}

// Hitos acotados del supervisor, nunca contenido de la terminal.
void nativeStage(const char* stage) {
    std::fprintf(stderr, "P04_STAGE %s\n", stage);
    if (std::fflush(stderr) != 0) fail("flush native stage", 0);
}

void expectEvent(HANDLE event, HANDLE child, const char* operation,
                 const std::atomic<ConsentShape>* selector = nullptr) {
    const HANDLE handles[] = {child, event};
    const DWORD wait = WaitForMultipleObjects(2, handles, FALSE, selector ? 30000u : INFINITE);
    if (wait == WAIT_TIMEOUT && selector) {
        // Bounded diagnostics: classify the last rendered shape without logging terminal contents.
        std::fprintf(stderr, "P04 selector-shape=%u\n", static_cast<unsigned>(selector->load()));
        std::fflush(stderr);
    }
    if (wait == WAIT_OBJECT_0) {
        DWORD code = 0;
        check(GetExitCodeProcess(child, &code), "get early child exit");
        std::fprintf(stderr, "P04 early-child-exit=%lu\n", code);
        std::fflush(stderr);
    }
    if (wait != WAIT_OBJECT_0 + 1) fail(operation, wait);
}

void send(HANDLE pipe, std::string_view text) {
    const auto size = static_cast<DWORD>(text.size());
    DWORD written = 0;
    check(WriteFile(pipe, text.data(), size, &written, nullptr), "WriteFile input");
    if (written != size) fail("short pipe write", written);
}

constexpr std::string_view pendingProofText = "{\"state\":\"pending-and-frozen\"}\n";
bool timelyPendingProof(std::string_view body, ULONGLONG observed, ULONGLONG deadline) {
    return observed < deadline && body == pendingProofText;
}
int supervise(bool hang, bool probeFailure, bool nativeDialog = false, bool nativeReopen = false, bool nativeApproved = false, bool notificationOnly = false) {
    const bool needsPendingProof = nativeDialog && !nativeReopen && !nativeApproved && !notificationOnly;
    wchar_t pendingProofPath[32768]{};
    if (needsPendingProof) {
        const DWORD pathLength = GetEnvironmentVariableW(L"P04_PENDING_ACK", pendingProofPath, 32768);
        if (!pathLength || pathLength >= 32768) fail("pending confirmation proof path unavailable", 0);
        if (GetFileAttributesW(pendingProofPath) != INVALID_FILE_ATTRIBUTES) fail("pending confirmation proof already exists", 0);
        const DWORD missing = GetLastError();
        if (missing != ERROR_FILE_NOT_FOUND) fail("pending confirmation proof preflight", missing);
    }
    const HANDLE job = CreateJobObjectW(nullptr, nullptr);
    check(job != nullptr, "CreateJobObjectW");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    check(SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits,
                                  static_cast<DWORD>(sizeof(limits))), "kill-on-close job");

    HANDLE inputRead{}, inputWrite{}, outputRead{}, outputWrite{};
    check(CreatePipe(&inputRead, &inputWrite, nullptr, 0), "input pipe");
    check(CreatePipe(&outputRead, &outputWrite, nullptr, 0), "output pipe");
    HPCON pseudo{};
    // El tercer selector contiene rutas, SHA e instrucciones completas de dos
    // Writers. Dar espacio al ensayo para mostrar título y opciones juntos,
    // sin cambiar el contenido ni aceptar una coincidencia de título sola.
    const COORD size = nativeApproved ? COORD{approvedViewportColumns, approvedViewportRows}
                                      : COORD{dialogViewportColumns, dialogViewportRows};
    const HRESULT result = CreatePseudoConsole(size, inputRead, outputWrite, 0, &pseudo);
    if (FAILED(result)) fail("CreatePseudoConsole", static_cast<unsigned long>(result));
    check(CloseHandle(inputRead), "close local ConPTY input end");
    check(CloseHandle(outputWrite), "close local ConPTY output end");

    Output out{};
    out.pipe = outputRead;
    out.approvedTrial = nativeApproved;
    out.nativeConsent = nativeDialog && !nativeReopen;
    out.notificationOnly = notificationOnly;
    if (nativeApproved) {
        out.secondConsent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        out.writerConsent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        out.activeWriters = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        check(out.secondConsent && out.writerConsent && out.activeWriters, "create approval trial events");
    }
    if (nativeDialog) {
        out.readyMarker = nativeReopen ? "P04-REOPEN-VERIFIED" : "P04-PI-READY";
        out.responseMarker = nativeReopen ? out.readyMarker : "Preparar dos carpetas Git aisladas?";
    }
    out.readyEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    check(out.readyEvent != nullptr, "CreateEventW ready");
    out.responseEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    check(out.responseEvent != nullptr, "CreateEventW response");
    const HANDLE reader = CreateThread(nullptr, 0, drain, &out, 0, nullptr);
    check(reader != nullptr, "CreateThread output drain");

    SIZE_T bytes = 0;
    if (InitializeProcThreadAttributeList(nullptr, 2, 0, &bytes) ||
        GetLastError() != ERROR_INSUFFICIENT_BUFFER || bytes == 0) {
        fail("attribute list sizing", GetLastError());
    }
    const auto attrs = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(LocalAlloc(LMEM_FIXED, bytes));
    check(attrs != nullptr, "LocalAlloc attributes");
    check(InitializeProcThreadAttributeList(attrs, 2, 0, &bytes), "initialize attributes");
    check(UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, pseudo,
                                    sizeof(pseudo), nullptr, nullptr), "attach ConPTY");
    // Assign atomically at CreateProcessW, not in a post-spawn window before resuming.
    HANDLE jobs[] = {job};
    check(UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, jobs,
                                    sizeof(jobs), nullptr, nullptr), "assign private job at creation");
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = static_cast<DWORD>(sizeof(startup));
    startup.lpAttributeList = attrs;
    PROCESS_INFORMATION child{};
    wchar_t exe[32768];
    const auto capacity = static_cast<DWORD>(sizeof(exe) / sizeof(exe[0]));
    const DWORD length = GetModuleFileNameW(nullptr, exe, capacity);
    check(length != 0 && length < capacity, "GetModuleFileNameW");
    wchar_t command[32768] = L"p04-conpty-supervisor --child";
    HANDLE nativeMapping{};
    NativeProcessSlot* nativeSlot{};
    if (nativeDialog) {
        const DWORD supervisorPid = GetCurrentProcessId();
        nativeMapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0,
            static_cast<DWORD>(sizeof(NativeProcessSlot)), nativeMappingName(supervisorPid).c_str());
        if (!nativeMapping || GetLastError() == ERROR_ALREADY_EXISTS) fail("create unique native process mapping", GetLastError());
        nativeSlot = static_cast<NativeProcessSlot*>(MapViewOfFile(nativeMapping, FILE_MAP_WRITE, 0, 0, sizeof(NativeProcessSlot)));
        check(nativeSlot != nullptr, "map supervisor process slot");
        nativeSlot->process = nullptr;
        const int commandLength = swprintf_s(command, L"p04-conpty-supervisor --native-child %lu", supervisorPid);
        if (commandLength <= 0) fail("format bridge command", 0);
    }
    check(CreateProcessW(exe, command, nullptr, nullptr, FALSE, EXTENDED_STARTUPINFO_PRESENT,
                         nullptr, nullptr, &startup.StartupInfo, &child), "CreateProcessW child");
    DeleteProcThreadAttributeList(attrs);
    LocalFree(attrs);
    check(CloseHandle(child.hThread), "close child thread handle");

    expectEvent(out.readyEvent, child.hProcess, "wait for console readiness");
    HANDLE piProcess{};
    if (nativeDialog) {
        piProcess = InterlockedCompareExchangePointer(&nativeSlot->process, nullptr, nullptr);
        check(piProcess != nullptr, "missing exact Pi handle");
        BOOL inJob = FALSE;
        check(IsProcessInJob(piProcess, job, &inJob) && inJob, "exact Pi must belong to private job");
        if (GetProcessId(piProcess) == child.dwProcessId) fail("Pi handle refers to bridge", 0);
        check(UnmapViewOfFile(nativeSlot), "unmap supervisor process slot");
        check(CloseHandle(nativeMapping), "close supervisor mapping");
    }
    const auto requireLivePi = [&]() {
        const DWORD state = WaitForSingleObject(piProcess, 0);
        if (state == WAIT_OBJECT_0) {
            DWORD code = 0;
            check(GetExitCodeProcess(piProcess, &code), "read autonomous Pi exit");
            fail("native Pi already exited", code);
        }
        if (state != WAIT_TIMEOUT) fail("observe exact Pi liveness", state);
    };
    const auto terminateNative = [&](DWORD expectedCode) {
        requireLivePi();
        check(TerminateJobObject(job, expectedCode), "terminate native private job");
        const DWORD waitedPi = WaitForSingleObject(piProcess, 5000);
        if (waitedPi != WAIT_OBJECT_0) fail("wait exact Pi exit", waitedPi);
        DWORD piCode = 0;
        check(GetExitCodeProcess(piProcess, &piCode), "read exact Pi exit status");
        if (piCode != expectedCode) fail("unexpected exact Pi exit", piCode);
        check(CloseHandle(piProcess), "close exact Pi process handle");
    };
    const auto requireCurrentSelector = [&](const char* title, bool answer) {
        const std::lock_guard<std::mutex> viewportLock(out.viewport);
        if (out.overflow || !consentRendered(out.bytes, title, nativeApproved))
            fail("consent selector no longer visible", 0);
        requireLivePi();
        if (answer) send(inputWrite, "\r");
    };
    if (nativeReopen) {
        // La reapertura verifica el estado en session_start; no se envía ninguna tecla.
        nativeStage("reopen-verified");
        if (WaitForSingleObject(child.hProcess, 0) != WAIT_TIMEOUT) fail("reopened child not live", 0);
        terminateNative(76);
        nativeStage("job-terminated");
    } else if (nativeDialog) {
        nativeStage("ready");
        // El modo sin consentimiento sigue enviando solo la orden de apertura.
        // La variante aprobada de ensayo tiene marcadores independientes y acotados.
        send(inputWrite, "/p04-observe\r");
        nativeStage("command-sent");
        expectEvent(out.responseEvent, child.hProcess, "wait for native ASEN consent dialog", nativeApproved ? &out.firstShape : nullptr);
        nativeStage(notificationOnly ? "notification-visible" : "dialog-visible");
        if (WaitForSingleObject(child.hProcess, 0) != WAIT_TIMEOUT) fail("native dialog child not live", 0);
        if (nativeApproved) {
            // Solo la variante de ensayo aislado responde a estos tres diálogos exactos.
            requireCurrentSelector(out.responseMarker, true);
            expectEvent(out.secondConsent, child.hProcess, "wait for child preparation consent", &out.secondShape);
            nativeStage("second-consent-visible");
            requireCurrentSelector("Preparar sesiones hijas Pi sin iniciar modelos?", true);
            expectEvent(out.writerConsent, child.hProcess, "wait for exact batch consent", &out.writerShape);
            nativeStage("writer-consent-visible");
            requireCurrentSelector("Autorizar las dos escrituras ODD exactas de este lote?", true);
            expectEvent(out.activeWriters, child.hProcess, "wait for both admitted fixture runners");
            nativeStage("two-roots-active");
            terminateNative(77);
        } else {
            if (needsPendingProof) {
                const ULONGLONG proofDeadline = GetTickCount64() + 12000;
                for (;;) {
                    requireLivePi();
                    const HANDLE proof = CreateFileW(pendingProofPath, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
                                                     nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
                    if (proof != INVALID_HANDLE_VALUE) {
                        char proofBytes[pendingProofText.size() + 1]{};
                        DWORD proofBytesRead = 0;
                        const BOOL read = ReadFile(proof, proofBytes, static_cast<DWORD>(sizeof(proofBytes)), &proofBytesRead, nullptr);
                        const DWORD readError = read ? ERROR_SUCCESS : GetLastError();
                        check(CloseHandle(proof), "close pending confirmation proof");
                        if (!read) fail("read pending confirmation proof", readError);
                        if (!timelyPendingProof(std::string_view(proofBytes, proofBytesRead), GetTickCount64(), proofDeadline))
                            fail("pending confirmation proof incomplete, invalid or late", 0);
                        break;
                    }
                    const DWORD openError = GetLastError();
                    if (openError != ERROR_FILE_NOT_FOUND) fail("open pending confirmation proof", openError);
                    if (GetTickCount64() >= proofDeadline) fail("fresh pending confirmation proof unavailable", 0);
                    Sleep(10);
                }
                requireCurrentSelector(out.responseMarker, false);
            } else {
                const std::lock_guard<std::mutex> viewportLock(out.viewport);
                if (out.overflow || out.renderedConsent || !notificationRendered(out.bytes, out.responseMarker))
                    fail("notification no longer visible or consent rendered", 0);
            }
            terminateNative(75);
        }
        nativeStage("job-terminated");
    } else if (probeFailure) {
        // Fallo deliberado: esperar una respuesta que no puede llegar porque no
        // se ha enviado el token. El hijo debe seguir vivo dentro del Job.
        const HANDLE probes[] = {child.hProcess, out.responseEvent};
        const DWORD failedProbe = WaitForMultipleObjects(2, probes, FALSE, 250);
        if (failedProbe != WAIT_TIMEOUT) fail("expected controlled probe timeout", failedProbe);
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION before{};
        check(QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &before,
              static_cast<DWORD>(sizeof(before)), nullptr), "query job before failed probe cleanup");
        if (before.ActiveProcesses != 1 || before.TotalProcesses != 1 ||
            WaitForSingleObject(child.hProcess, 0) != WAIT_TIMEOUT) {
            fail("failed probe did not leave live child in job", before.ActiveProcesses);
        }
        // Terminar explícitamente el Job y observar el hijo antes de cerrar
        // la consola. Esto es limpieza forzada, no un cierre limpio de Pi.
        check(TerminateJobObject(job, probeFailureExit), "terminate job after failed probe");
    } else {
        send(inputWrite, std::string(token) + '\r');
        expectEvent(out.responseEvent, child.hProcess, "wait for token roundtrip");
        send(inputWrite, "done\r");
    }
    const DWORD waited = WaitForSingleObject(child.hProcess, (probeFailure || nativeDialog) ? 5000 : INFINITE);
    if (waited != WAIT_OBJECT_0) fail("wait for child exit", waited);
    DWORD exitCode = 0;
    check(GetExitCodeProcess(child.hProcess, &exitCode), "GetExitCodeProcess");
    if (exitCode != (nativeReopen ? 76u : (nativeDialog ? (nativeApproved ? 77u : 75u) : (probeFailure ? probeFailureExit : childExit)))) fail("unexpected child exit", exitCode);
    check(CloseHandle(child.hProcess), "close child process handle");
    if (nativeDialog) nativeStage("child-exited");

    ClosePseudoConsole(pseudo); // Keep the independent reader running until after this returns.
    if (nativeDialog) nativeStage("conpty-closed");
    check(CloseHandle(inputWrite), "close host input");
    const DWORD drained = WaitForSingleObject(reader, INFINITE);
    if (drained != WAIT_OBJECT_0) fail("wait for output EOF", drained);
    const bool responseSeen = notificationOnly ? out.renderedNotification
        : out.nativeConsent ? out.renderedConsent : out.bytes.find(out.responseMarker) != std::string::npos;
    if (notificationOnly && out.renderedConsent) fail("notification-only rendered a consent selector", 0);
    if (out.end != ERROR_BROKEN_PIPE || out.overflow ||
        out.bytes.find(out.readyMarker) == std::string::npos ||
        responseSeen == probeFailure) fail("output drain", out.end);
    if (nativeDialog) nativeStage("eof-drained");
    check(CloseHandle(reader), "close reader");
    check(CloseHandle(out.readyEvent), "close ready event");
    check(CloseHandle(out.responseEvent), "close response event");
    if (nativeApproved) {
        check(CloseHandle(out.secondConsent), "close second consent event");
        check(CloseHandle(out.writerConsent), "close writer consent event");
        check(CloseHandle(out.activeWriters), "close active writers event");
    }
    check(CloseHandle(outputRead), "close host output");
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
    const ULONGLONG accountingDeadline = GetTickCount64() + 5000;
    bool emptyBeforeDeadline = false;
    do {
        check(QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &accounting,
                                        static_cast<DWORD>(sizeof(accounting)), nullptr), "query job");
        if (accounting.ActiveProcesses == 0 && GetTickCount64() < accountingDeadline) {
            emptyBeforeDeadline = true;
            break;
        }
        Sleep(25);
    } while (GetTickCount64() < accountingDeadline);
    if (!emptyBeforeDeadline || (nativeDialog ? accounting.TotalProcesses < 2 : accounting.TotalProcesses != 1)) {
        fail("unexpected job accounting", accounting.ActiveProcesses);
    }
    check(CloseHandle(job), "close private job");
    if (nativeDialog) {
        nativeStage("job-empty");
        if (nativeReopen) {
            std::printf("P04 native-reopen=verified input=none child=terminated:76 close=returned eof=drained job=empty --native-reopen\n");
            if (std::fflush(stdout) != 0) fail("flush native reopen cleanup receipt", 0);
            return 76;
        }
        if (nativeApproved) {
            std::printf("P04 native-approved=fixture-three-dialogs two-roots=active child=terminated:77 close=returned eof=drained job=empty --native-approved\n");
            if (std::fflush(stdout) != 0) fail("flush native approved cleanup receipt", 0);
            return 77;
        }
        if (notificationOnly) {
            std::printf("P04 native-notification=visible dialog=absent child=terminated:75 close=returned eof=drained job=empty --native-notification\n");
            if (std::fflush(stdout) != 0) fail("flush notification receipt", 0);
            return 75;
        }
        std::printf("P04 native-dialog=visible input=command-only child=terminated:75 close=returned eof=drained job=empty --native-dialog\n");
        if (std::fflush(stdout) != 0) fail("flush native dialog cleanup receipt", 0);
        return 75;
    }
    if (probeFailure) {
        std::printf("P04 probe=timeout child=terminated:%lu close=returned eof=drained job=empty --probe-failure\n", exitCode);
        if (std::fflush(stdout) != 0) fail("flush failed probe cleanup receipt", 0);
        return static_cast<int>(probeFailureExit);
    }
    std::printf("P04 token=%s exit=%lu close=returned eof=drained job=empty %s\n",
                token, exitCode, hang ? "--hang" : "--normal");
    if (std::fflush(stdout) != 0) fail("flush cleanup receipt", 0);
    if (hang) {
        for (;;) Sleep(INFINITE); // Only after the child and PTY cleanup receipt, for the outer watchdog.
    }
    return 0;
}
} // namespace

int main(int argc, char** argv) {
    if (argc == 3 && std::string_view(argv[1]) == "--native-child") {
        char* end{};
        const unsigned long pid = std::strtoul(argv[2], &end, 10);
        if (!pid || !end || *end) fail("invalid supervisor pid", 0);
        return nativeConsoleChild(static_cast<DWORD>(pid));
    }
    if (argc == 2) {
        const std::string_view mode = argv[1];
        if (mode == "--child") return syntheticChild();
        check(timelyPendingProof(pendingProofText, 99, 100), "pending proof complete and on time");
        check(!timelyPendingProof(pendingProofText, 100, 100), "pending proof at excluded deadline");
        check(!timelyPendingProof(pendingProofText, 101, 100), "pending proof late");
        check(!timelyPendingProof("", 99, 100), "pending proof empty");
        check(!timelyPendingProof(pendingProofText.substr(0, pendingProofText.size() - 1), 99, 100), "pending proof truncated");
        // Controles del bloque visible: ni texto suelto ni una fila borrada autorizan.
        const std::string title = "P04 selector";
        std::string border;
        for (int i = 0; i < 32; ++i) border += borderCell;
        const std::string opening = border + "\r\n\r\n";
        const std::string labels = "\r\n\r\n \xe2\x86\x92 Yes\r\n   No\r\n\r\n ";
        const std::string options = labels + std::string(consentHints) + "\r\n\r\n" + border;
        check(consentRendered(opening + title + options, title.c_str()), "consent parser positive");
        check(!consentRendered(opening + title + " \xe2\x86\x92 Yes No navigate select cancel", title.c_str()), "consent parser flat status");
        check(!consentRendered(opening + title + options.substr(0, options.size() - border.size()), title.c_str()), "consent parser unframed");
        std::string longDescription = "\r\nConfirmation description\r\n\r\n";
        for (int i = 0; i < 25; ++i) longDescription += "\r\nWrapped or multiline prompt row";
        check(consentRendered(opening + title + longDescription + options, title.c_str(), true), "consent parser long confirm message");
        check(!consentRendered(opening + title + "\r\n\r\n" + border + options, title.c_str()), "consent parser separate block");
        check(!consentRendered(opening + title + "\r\n\r\n \xe2\x86\x92 Yes\r\n   Not selected\r\n\r\n " + std::string(consentHints) + "\r\n\r\n" + border, title.c_str()), "consent parser partial label");
        check(!consentRendered(opening + title + "\x1b[2J" + options, title.c_str()), "consent parser stale title");
        check(consentRendered(opening + title + "\x1b[2J\x1b[H" + opening + title + options, title.c_str()), "consent parser redraw");
        check(!consentRendered(opening + title + "\r\x1b[2K" + options, title.c_str()), "consent parser erased line");
        check(!consentRendered(opening + title + "\r\nprogress\x1b[A\r\x1b[2K" + options, title.c_str()), "consent parser erased earlier row");
        check(consentRendered(opening + title + "\r\nprogress\r\x1b[2K\x1b[A" + options, title.c_str()), "consent parser incremental redraw");
        const std::string erasedTitle = opening + title + "\r\x1b[999X" + options;
        check(!consentRendered(erasedTitle, title.c_str()), "consent parser ECH-erased title");
        check(terminalText("ABC\r\x1b[X" "Z", 3, 1) == "ZBC\n", "ECH default count and cursor preservation");
        const std::string widget = "P04-NOTIFICATION-ONLY";
        check(notificationRendered(title + "\r\n" + widget, title), "notification visible positive");
        check(!notificationRendered("\x1b]0;" + title + "\a" + widget, title), "notification OSC-only title");
        check(!notificationRendered(title + "\r\x1b[99X\r\n" + widget, title), "notification erased title");
        check(!notificationRendered(title + "\r\n\x1b]0;" + widget + "\x1b\\", title), "notification OSC-only widget");

        if (mode == "--native-dialog") return supervise(false, false, true);
        if (mode == "--native-notification") return supervise(false, false, true, false, false, true);
        if (mode == "--native-reopen") return supervise(false, false, true, true);
        if (mode == "--native-approved") return supervise(false, false, true, false, true);
        if (mode == "--normal" || mode == "--hang" || mode == "--probe-failure") {
            return supervise(mode == "--hang", mode == "--probe-failure");
        }
    }
    fail("invalid fixture mode", 0);
}

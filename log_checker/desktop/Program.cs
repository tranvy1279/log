using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LogCheckerApp
{
    internal static class Program
    {
        private static readonly Dictionary<string, string> ResourceMimeTypes =
            new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                { "index.html", "text/html; charset=utf-8" },
                { "styles.css", "text/css; charset=utf-8" },
                { "parser.js", "application/javascript; charset=utf-8" },
                { "analytics.js", "application/javascript; charset=utf-8" },
                { "chart.js", "application/javascript; charset=utf-8" },
                { "app.js", "application/javascript; charset=utf-8" },
                { "app.ico", "image/x-icon" },
            };

        private static readonly ManualResetEventSlim ShutdownEvent = new ManualResetEventSlim(false);
        private static readonly object TimerLock = new object();

        // Diagnostics: append errors to %LOCALAPPDATA%\LogChecker\server.log
        // so a failing launch leaves evidence instead of a silent reset.
        private static void LogError(string where, Exception ex)
        {
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LogChecker"
                );
                Directory.CreateDirectory(dir);
                File.AppendAllText(
                    Path.Combine(dir, "server.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " [" + where + "] " +
                    (ex == null ? "" : ex.ToString()) + Environment.NewLine
                );
            }
            catch
            {
            }
        }

        // The WebView2 managed assemblies and the native WebView2Loader.dll
        // are embedded as resources so LogChecker.exe stays a single file the
        // user can copy anywhere. Managed assemblies load from memory via
        // AssemblyResolve; the native loader is extracted once to
        // %LOCALAPPDATA%\LogChecker\native\ and found via SetDllDirectory.
        private static Assembly ResolveEmbeddedAssembly(object sender, ResolveEventArgs args)
        {
            string name = new AssemblyName(args.Name).Name;
            if (name != "Microsoft.Web.WebView2.Core" &&
                name != "Microsoft.Web.WebView2.WinForms")
            {
                return null;
            }
            using (Stream stream = Assembly.GetExecutingAssembly()
                       .GetManifestResourceStream(name + ".dll"))
            {
                if (stream == null) return null;
                byte[] bytes = new byte[stream.Length];
                int offset = 0;
                while (offset < bytes.Length)
                {
                    int read = stream.Read(bytes, offset, bytes.Length - offset);
                    if (read <= 0) break;
                    offset += read;
                }
                return Assembly.Load(bytes);
            }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetDllDirectory(string lpPathName);

        private static void PrepareNativeLoader()
        {
            string dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LogChecker",
                "native"
            );
            Directory.CreateDirectory(dir);
            string loaderPath = Path.Combine(dir, "WebView2Loader.dll");
            using (Stream stream = Assembly.GetExecutingAssembly()
                       .GetManifestResourceStream("WebView2Loader.dll"))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException(
                        "Embedded WebView2Loader.dll resource is missing.");
                }
                bool needsWrite = !File.Exists(loaderPath) ||
                                  new FileInfo(loaderPath).Length != stream.Length;
                if (needsWrite)
                {
                    using (FileStream fs = new FileStream(
                               loaderPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        stream.CopyTo(fs);
                    }
                }
            }
            SetDllDirectory(dir);
        }

        private static System.Threading.Timer _idleShutdownTimer;
        private static System.Threading.Timer _startupTimeoutTimer;
        private static int _activeClients = 0;
        private static int _everConnected = 0;
        private static int _shuttingDown = 0;
        private static string _initialLogPath = null;
        private static bool _noBrowser = false;

        [STAThread]
        private static int Main(string[] args)
        {
            AppDomain.CurrentDomain.AssemblyResolve += ResolveEmbeddedAssembly;
            AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs e)
            {
                LogError("UnhandledException", e.ExceptionObject as Exception);
            };
            int requestedPort = 0;
            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (string.Equals(arg, "--no-browser", StringComparison.OrdinalIgnoreCase))
                {
                    _noBrowser = true;
                }
                else if (string.Equals(arg, "--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], out parsed) && parsed >= 0 && parsed <= 65535)
                    {
                        requestedPort = parsed;
                    }
                    i++;
                }
                else if (!arg.StartsWith("--", StringComparison.Ordinal) && _initialLogPath == null)
                {
                    try
                    {
                        string full = Path.GetFullPath(arg);
                        if (File.Exists(full))
                        {
                            _initialLogPath = full;
                        }
                    }
                    catch
                    {
                    }
                }
            }

            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, requestedPort);
                listener.Start();
            }
            catch (Exception ex)
            {
                if (!_noBrowser)
                {
                    MessageBox.Show(
                        "Khong the khoi chay may chu cuc bo:\n" + ex.Message,
                        "Log Checker",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
                return 1;
            }

            int boundPort = ((IPEndPoint)listener.LocalEndpoint).Port;
            string baseUrl = "http://127.0.0.1:" + boundPort + "/";

            Thread acceptThread = new Thread(delegate() { AcceptLoop(listener); });
            acceptThread.IsBackground = true;
            acceptThread.Start();

            if (_noBrowser)
            {
                Console.WriteLine("LogChecker listening on " + baseUrl);
                Console.Out.Flush();
                ShutdownEvent.Wait();
            }
            else if (TryRunAppWindow(baseUrl))
            {
                // Real application window ran and was closed by the user.
                RequestShutdown();
            }
            else
            {
                // WebView2 unavailable: fall back to an Edge/Chrome app
                // window, then to the default browser.
                LaunchBrowserFallback(baseUrl);
                // Guard against orphaned process if browser fails to connect at startup.
                _startupTimeoutTimer = new System.Threading.Timer(delegate(object state)
                {
                    if (Volatile.Read(ref _everConnected) == 0)
                    {
                        RequestShutdown();
                    }
                }, null, 180000, Timeout.Infinite);
                ShutdownEvent.Wait();
            }

            try { listener.Stop(); } catch { }
            DisposeTimers();
            return 0;
        }

        private static void RequestShutdown()
        {
            Interlocked.Exchange(ref _shuttingDown, 1);
            ShutdownEvent.Set();
        }

        private static void DisposeTimers()
        {
            Interlocked.Exchange(ref _shuttingDown, 1);
            lock (TimerLock)
            {
                if (_idleShutdownTimer != null)
                {
                    _idleShutdownTimer.Dispose();
                    _idleShutdownTimer = null;
                }
                if (_startupTimeoutTimer != null)
                {
                    _startupTimeoutTimer.Dispose();
                    _startupTimeoutTimer = null;
                }
            }
        }

        // Hosts the UI in a real desktop window (WinForms + WebView2)
        // instead of an Edge --app window. Returns true when the window ran
        // (user closed it); false when WebView2 could not initialize, so the
        // caller can fall back to a browser window.
        private static bool TryRunAppWindow(string url)
        {
            bool initialized = false;
            try
            {
                PrepareNativeLoader();

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                using (Form form = new Form())
                using (WebView2 webView = new WebView2())
                {
                    form.Text = "Log Checker";
                    form.StartPosition = FormStartPosition.CenterScreen;
                    form.ClientSize = new Size(1360, 860);
                    form.MinimumSize = new Size(960, 600);
                    try
                    {
                        using (Stream iconStream = Assembly.GetExecutingAssembly()
                                   .GetManifestResourceStream("app.ico"))
                        {
                            if (iconStream != null)
                            {
                                form.Icon = new Icon(iconStream);
                            }
                        }
                    }
                    catch
                    {
                        // Icon is cosmetic; never block startup on it.
                    }

                    webView.Dock = DockStyle.Fill;
                    form.Controls.Add(webView);

                    form.Load += async delegate(object sender, EventArgs e)
                    {
                        try
                        {
                            string userDataFolder = Path.Combine(
                                Environment.GetFolderPath(
                                    Environment.SpecialFolder.LocalApplicationData),
                                "LogChecker",
                                "WebView2Profile"
                            );
                            CoreWebView2EnvironmentOptions options =
                                new CoreWebView2EnvironmentOptions();
                            // The UI is served from 127.0.0.1; a system proxy
                            // that does not bypass localhost would refuse it.
                            options.AdditionalBrowserArguments = "--no-proxy-server";
                            CoreWebView2Environment environment =
                                await CoreWebView2Environment.CreateAsync(
                                    null, userDataFolder, options);
                            await webView.EnsureCoreWebView2Async(environment);
                            webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                            initialized = true;
                            webView.CoreWebView2.Navigate(url);
                        }
                        catch (Exception ex)
                        {
                            LogError("WebView2Init", ex);
                            form.Close();
                        }
                    };

                    Application.Run(form);
                }
                return initialized;
            }
            catch (Exception ex)
            {
                LogError("TryRunAppWindow", ex);
                return false;
            }
        }

        private static void LaunchBrowserFallback(string url)
        {
            string browserExe = FindChromiumAppBrowser();
            if (browserExe != null)
            {
                try
                {
                    string profileDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "LogChecker",
                        "AppProfile"
                    );
                    Directory.CreateDirectory(profileDir);

                    // --no-proxy-server: the app is served from 127.0.0.1;
                    // a system proxy that does not bypass localhost would
                    // refuse the connection (ERR_CONNECTION_REFUSED).
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browserExe;
                    psi.Arguments = string.Format(
                        "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size=1360,860 --no-first-run --no-default-browser-check --no-proxy-server",
                        url,
                        profileDir
                    );
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return;
                }
                catch
                {
                    // Fall through to default shell browser open.
                }
            }

            try
            {
                ProcessStartInfo fallback = new ProcessStartInfo(url);
                fallback.UseShellExecute = true;
                Process.Start(fallback);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Khong the mo trinh duyet tai " + url + "\n" + ex.Message,
                    "Log Checker",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                ShutdownEvent.Set();
            }
        }

        private static string FindChromiumAppBrowser()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = new string[]
            {
                Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(localApp, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(pf86, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(localApp, "Google", "Chrome", "Application", "chrome.exe"),
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i]))
                {
                    return candidates[i];
                }
            }
            return null;
        }

        private static void AcceptLoop(TcpListener listener)
        {
            while (!ShutdownEvent.IsSet)
            {
                TcpClient client = null;
                try
                {
                    client = listener.AcceptTcpClient();
                }
                catch
                {
                    break;
                }

                TcpClient captured = client;
                ThreadPool.QueueUserWorkItem(delegate(object state)
                {
                    HandleClient(captured);
                });
            }
        }

        private static void HandleClient(TcpClient client)
        {
            try
            {
                client.NoDelay = true;
                using (client)
                using (NetworkStream stream = client.GetStream())
                {
                    stream.ReadTimeout = 10000;
                    string requestLine = ReadRequestHeaders(stream);
                    if (string.IsNullOrEmpty(requestLine))
                    {
                        return;
                    }

                    // Any real HTTP request proves the browser reached us;
                    // do not rely solely on the keepalive stream, which can
                    // arrive late on first Edge profile creation and let the
                    // startup guard kill the server (connection refused).
                    Interlocked.Exchange(ref _everConnected, 1);

                    string[] parts = requestLine.Split(' ');
                    if (parts.Length < 2)
                    {
                        WriteTextResponse(stream, 400, "Bad Request", "text/plain; charset=utf-8", "Bad Request");
                        return;
                    }

                    string method = parts[0].ToUpperInvariant();
                    string rawTarget = parts[1];
                    int qIdx = rawTarget.IndexOf('?');
                    string path = qIdx >= 0 ? rawTarget.Substring(0, qIdx) : rawTarget;

                    if (method != "GET" && method != "HEAD")
                    {
                        WriteTextResponse(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", "Method Not Allowed");
                        return;
                    }

                    if (path == "/api/health")
                    {
                        string json = string.Format(
                            "{{\"ok\":true,\"mode\":\"exe\",\"hasInitialLog\":{0}}}",
                            HasInitialLog() ? "true" : "false"
                        );
                        WriteTextResponse(stream, 200, "OK", "application/json; charset=utf-8", method == "HEAD" ? "" : json);
                        return;
                    }

                    if (path == "/api/initial-log")
                    {
                        HandleInitialLogMeta(stream, method == "HEAD");
                        return;
                    }

                    if (path == "/api/initial-log/content")
                    {
                        HandleInitialLogContent(stream, method == "HEAD");
                        return;
                    }

                    if (path == "/api/keepalive")
                    {
                        HandleKeepalive(stream);
                        return;
                    }

                    if (path == "/api/shutdown")
                    {
                        WriteTextResponse(stream, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}");
                        RequestShutdown();
                        return;
                    }

                    string resourceName;
                    if (path == "/") resourceName = "index.html";
                    else if (path == "/favicon.ico") resourceName = "app.ico";
                    else resourceName = Uri.UnescapeDataString(path).TrimStart('/');
                    string mimeType;
                    if (!ResourceMimeTypes.TryGetValue(resourceName, out mimeType))
                    {
                        WriteTextResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", "Not Found");
                        return;
                    }

                    ServeEmbeddedResource(stream, resourceName, mimeType, method == "HEAD");
                }
            }
            catch (Exception ex)
            {
                LogError("HandleClient", ex);
            }
        }

        private static string ReadRequestHeaders(NetworkStream stream)
        {
            byte[] buffer = new byte[8192];
            int total = 0;
            while (total < buffer.Length)
            {
                int read = stream.Read(buffer, total, buffer.Length - total);
                if (read <= 0) break;
                total += read;

                for (int i = 3; i < total; i++)
                {
                    if (buffer[i - 3] == '\r' && buffer[i - 2] == '\n' && buffer[i - 1] == '\r' && buffer[i] == '\n')
                    {
                        string headersText = Encoding.ASCII.GetString(buffer, 0, total);
                        int lineEnd = headersText.IndexOf("\r\n", StringComparison.Ordinal);
                        return lineEnd > 0 ? headersText.Substring(0, lineEnd) : headersText;
                    }
                }
            }
            return null;
        }

        private static bool HasInitialLog()
        {
            return !string.IsNullOrEmpty(_initialLogPath) && File.Exists(_initialLogPath);
        }

        private static void HandleInitialLogMeta(NetworkStream stream, bool headOnly)
        {
            if (!HasInitialLog())
            {
                WriteTextResponse(stream, 200, "OK", "application/json; charset=utf-8", headOnly ? "" : "{\"available\":false}");
                return;
            }

            try
            {
                FileInfo fi = new FileInfo(_initialLogPath);
                DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
                long mtimeMs = (long)(fi.LastWriteTimeUtc - epoch).TotalMilliseconds;
                string json = string.Format(
                    "{{\"available\":true,\"fileName\":\"{0}\",\"sizeBytes\":{1},\"mtimeMs\":{2}}}",
                    EscapeJson(fi.Name),
                    fi.Length,
                    mtimeMs
                );
                WriteTextResponse(stream, 200, "OK", "application/json; charset=utf-8", headOnly ? "" : json);
            }
            catch
            {
                WriteTextResponse(stream, 200, "OK", "application/json; charset=utf-8", headOnly ? "" : "{\"available\":false}");
            }
        }

        private static void HandleInitialLogContent(NetworkStream stream, bool headOnly)
        {
            if (!HasInitialLog())
            {
                WriteTextResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", "No initial log");
                return;
            }

            try
            {
                using (FileStream fs = new FileStream(_initialLogPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    long len = fs.Length;
                    string headers = string.Format(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {0}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                        len
                    );
                    byte[] hdrBytes = Encoding.ASCII.GetBytes(headers);
                    stream.Write(hdrBytes, 0, hdrBytes.Length);
                    if (!headOnly)
                    {
                        fs.CopyTo(stream, 65536);
                    }
                    stream.Flush();
                }
            }
            catch
            {
                WriteTextResponse(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", "Error reading log file");
            }
        }

        private static void ServeEmbeddedResource(NetworkStream stream, string resourceName, string mimeType, bool headOnly)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream resStream = asm.GetManifestResourceStream(resourceName))
            {
                if (resStream == null)
                {
                    WriteTextResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", "Not Found");
                    return;
                }

                byte[] body;
                using (MemoryStream ms = new MemoryStream())
                {
                    resStream.CopyTo(ms);
                    body = ms.ToArray();
                }

                string headers = string.Format(
                    "HTTP/1.1 200 OK\r\nContent-Type: {0}\r\nContent-Length: {1}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
                    mimeType,
                    body.Length
                );
                byte[] hdrBytes = Encoding.ASCII.GetBytes(headers);
                stream.Write(hdrBytes, 0, hdrBytes.Length);
                if (!headOnly && body.Length > 0)
                {
                    stream.Write(body, 0, body.Length);
                }
                stream.Flush();
            }
        }

        private static void HandleKeepalive(NetworkStream stream)
        {
            Interlocked.Exchange(ref _everConnected, 1);
            Interlocked.Increment(ref _activeClients);
            CancelShutdownTimers();

            try
            {
                byte[] headerBytes = Encoding.ASCII.GetBytes(
                    "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: text/event-stream\r\n" +
                    "Cache-Control: no-cache\r\n" +
                    "Connection: keep-alive\r\n\r\n" +
                    ": connected\n\n"
                );
                stream.Write(headerBytes, 0, headerBytes.Length);
                stream.Flush();

                byte[] keepaliveBytes = Encoding.ASCII.GetBytes(": ping\n\n");
                while (!ShutdownEvent.Wait(1500))
                {
                    stream.Write(keepaliveBytes, 0, keepaliveBytes.Length);
                    stream.Flush();
                }
            }
            catch
            {
                // Client disconnected when app window closed or navigated away.
            }
            finally
            {
                int remaining = Interlocked.Decrement(ref _activeClients);
                if (remaining <= 0)
                {
                    ScheduleIdleShutdown();
                }
            }
        }

        private static void CancelShutdownTimers()
        {
            lock (TimerLock)
            {
                if (_idleShutdownTimer != null)
                {
                    _idleShutdownTimer.Dispose();
                    _idleShutdownTimer = null;
                }
                if (_startupTimeoutTimer != null)
                {
                    _startupTimeoutTimer.Dispose();
                    _startupTimeoutTimer = null;
                }
            }
        }

        private static void ScheduleIdleShutdown()
        {
            lock (TimerLock)
            {
                if (Volatile.Read(ref _shuttingDown) != 0)
                {
                    return;
                }
                if (_idleShutdownTimer != null)
                {
                    _idleShutdownTimer.Dispose();
                }
                _idleShutdownTimer = new System.Threading.Timer(delegate(object state)
                {
                    if (Volatile.Read(ref _activeClients) <= 0)
                    {
                        RequestShutdown();
                    }
                }, null, 3500, Timeout.Infinite);
            }
        }

        private static void WriteTextResponse(NetworkStream stream, int code, string statusText, string contentType, string bodyText)
        {
            byte[] body = Encoding.UTF8.GetBytes(bodyText ?? "");
            string headers = string.Format(
                "HTTP/1.1 {0} {1}\r\nContent-Type: {2}\r\nContent-Length: {3}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                code,
                statusText,
                contentType,
                body.Length
            );
            byte[] hdrBytes = Encoding.ASCII.GetBytes(headers);
            stream.Write(hdrBytes, 0, hdrBytes.Length);
            if (body.Length > 0)
            {
                stream.Write(body, 0, body.Length);
            }
            stream.Flush();
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32)
                        {
                            sb.AppendFormat("\\u{0:X4}", (int)c);
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            return sb.ToString();
        }
    }
}

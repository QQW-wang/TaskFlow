using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;

internal static class Paths {
    internal static readonly string Here = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    internal static readonly string Version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    internal static readonly string Normal = Path.Combine(Local, "Programs", "TaskFlow");
    internal static string MutexName(string home) {
        using (var hash = SHA256.Create()) {
            var bytes = hash.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(home).TrimEnd('\\').ToUpperInvariant()));
            return @"Local\TaskFlow-" + BitConverter.ToString(bytes, 0, 16);
        }
    }
}

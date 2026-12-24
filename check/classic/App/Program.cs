using System;
using Newtonsoft.Json;

namespace App
{
    public static class Program
    {
        public static string Greeting(string name)
        {
            return JsonConvert.SerializeObject(new { hello = name });
        }

        public static void Main()
        {
            Console.WriteLine(Greeting(".NET Framework " + Environment.Version.Major));
        }
    }
}

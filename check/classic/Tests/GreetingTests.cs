using App;
using NUnit.Framework;

namespace Tests
{
    public class GreetingTests
    {
        [Test]
        public void Greets()
        {
            Assert.That(Program.Greeting("you"), Is.EqualTo("{\"hello\":\"you\"}"));
        }
    }
}

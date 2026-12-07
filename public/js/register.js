const form = document.getElementById("register-form");
const message = document.getElementById("message");

const savedName = localStorage.getItem("userName");

if (savedName) {
    message.textContent = "Сіз тіркелгенсіз: " + savedName;
}

form.addEventListener("submit", function(e) {
    e.preventDefault();

    const name = document.getElementById("name").value.trim();
    const email = document.getElementById("email").value.trim();

    if (name === "") {
        message.textContent = "Атыңызды жазыңыз!";
        return;
    }

    localStorage.setItem("userName", name);
    localStorage.setItem("userEmail", email);

    message.textContent = "Рақмет, " + name + "! Сіз тіркелдіңіз.";
    form.reset();
});

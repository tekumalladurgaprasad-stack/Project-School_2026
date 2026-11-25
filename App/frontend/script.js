
const sidebar = document.getElementById("sidebar");
const toggleSidebar = document.getElementById("toggleSidebar");

const navItems = document.querySelectorAll(".nav-item[data-page]");
const pages = document.querySelectorAll(".page");
const pageTitle = document.getElementById("pageTitle");

// Sidebar toggle

toggleSidebar.addEventListener("click", () => {
    sidebar.classList.toggle("collapsed");
});

// Page navigation

function showPage(pageName) {

    pages.forEach(page => {
        page.classList.remove("active");
    });

    navItems.forEach(item => {
        item.classList.remove("active");
    });

    const selectedPage = document.getElementById(pageName);
    const selectedItem = document.querySelector(
        `.nav-item[data-page="${pageName}"]`
    );

    if (!selectedPage) return;

    selectedPage.classList.add("active");

    if (selectedItem) {
        selectedItem.classList.add("active");

        pageTitle.textContent = selectedItem.dataset.page
            .replace("-", " ")
            .replace(/\b\w/g, char => char.toUpperCase());
    }
}

// Navigation event listeners

navItems.forEach(item => {
    item.addEventListener("click", () => {
        showPage(item.dataset.page);
    });
});

// Keyboard shortcuts

document.addEventListener("keydown", event => {

    if (event.ctrlKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        sidebar.classList.toggle("collapsed");
    }

    if (event.altKey) {
        const shortcuts = {
            "1": "dashboard",
            "2": "customers",
            "3": "assessments",
            "4": "analytics"
        };

        if (shortcuts[event.key]) {
            event.preventDefault();
            showPage(shortcuts[event.key]);
        }
    }
});
// Quick Actions

const quickActions = document.querySelectorAll(".quick-action");

quickActions.forEach(button => {

    button.addEventListener("click", () => {

        const action = button.dataset.action;

        switch (action) {

            case "add-customer":
            case "new-record":
            case "find-customer":
                showPage("customers");
                break;

            case "assessment":
                showPage("assessments");
                break;

        }

    });

});
// View All buttons

const viewAllButtons = document.querySelectorAll(".view-all[data-page]");

viewAllButtons.forEach(button => {
    button.addEventListener("click", () => {
        showPage(button.dataset.page);
    });
});
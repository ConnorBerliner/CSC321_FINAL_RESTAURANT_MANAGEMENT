Cooked Crew: Restaurant Management Tool

Setup:
    Requirements:
        -Python 3.10 or newer
        -Node.js 20.19 or newer

    Backend:
        Run the following commands within the directory ./backend
        ```
        python3 -m venv .venv
        .venv\Scripts\active
        pip install -r requirements.txt
        python3 setup_env.py
        python3 manage.py migrate
        python3 manage.py seed    #the password for the accounts will be generated in the terminal for the project use case when seed is ran.
        python3 manage.py runserver
        ```

    Frontend:
        In a new terminal run the following code in the directory ./frontend

        ```
        npm install
        npm run dev
        ```

Features:
1. Staff Login and Logout
    -Location: Sign-in Screen

2. Role-based Priviledges
    -Location: Throughout project

3. Menu Management
    -Location: Menu

4. Table Management:
    -Location: Floor

5. Reservation & Waitlist
    -Location: Reservations

6. Order Management
    -Location: Floor

7. Kitchen Management
    -Location: Kitchen

8. Payment & Billing
    -Location: Orders

9. Inventory Stock
    -Location: Inventory

10. Recipe Management
    -Location: Menu

11. Automated Stock Management
    -Location: Inventory, Kitchen

12. Suppliers and Orders
    -Location: Purchasing

13. Waste Log
    -Location: Waste Log

14. Employee Shift Management
    -Location: Schedule

15. Sales Dashboard
    -Location: Dashboard
    

User Roles:

-Manager: Admin, All privileges

-Server: Floor, Orders, Reservations, Menu, Schedule, Payments

-Host: Floor, Reservations, Menu, Schedule

-Kitchen: Kitchen, Waste Log, Inventory, Recipes, Schedule

All users log in through the same generated password during manage.py seed. Usernames are the same as the user roles: 'manager', 'server', 'host', 'kitchen'.

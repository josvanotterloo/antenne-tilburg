Feature: Supplier active status

  Scenario: The suppliers list defaults to showing only active suppliers
    Given a mix of active and inactive suppliers exists
    When an admin opens the suppliers list with no filter
    Then only the active suppliers are shown

  Scenario: Including inactive suppliers in the suppliers list
    Given a mix of active and inactive suppliers exists
    When an admin opens the suppliers list with inactive suppliers included
    Then both active and inactive suppliers are shown

  Scenario: The add-product supplier picker only offers active suppliers
    Given a mix of active and inactive suppliers exists
    When the add-product form searches for a supplier
    Then only the active suppliers are offered

  Scenario: Quick-adding a brand-new supplier from the add-product form
    Given no supplier named "Kalahari" exists
    When the add-product form quick-adds a supplier named "Kalahari"
    Then a new active supplier named "Kalahari" is created

  Scenario: Quick-adding a supplier name that matches an existing active supplier
    Given an active supplier named "Kalahari" exists
    When the add-product form quick-adds a supplier named "KALAHARI"
    Then the quick-add is rejected as already existing, and no new supplier is created

  Scenario: Quick-adding a supplier name that matches an existing inactive supplier
    Given an inactive supplier named "Kalahari" exists
    When the add-product form quick-adds a supplier named "KALAHARI"
    Then the quick-add is rejected with the distinct inactive-duplicate message, and no new supplier is created

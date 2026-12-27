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

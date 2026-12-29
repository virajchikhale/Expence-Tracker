"use client"
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Search, X, ChevronDown, Filter} from 'lucide-react';
import { apiService } from '@/lib/api';
import { money } from '@/lib/utils';
import { useDebounce } from 'use-debounce';
import Navbar from '../../components/navbar/page'; 

// --- TYPE DEFINITIONS (Should reflect your actual types) ---
interface Account {
    id: string;
    name: string;
    type: 'personal' | 'friend';
    balance: number;
    current_balance: number;
}

interface Transaction {
    id: string;
    date: string;
    description: string;
    place: string;
    amount: number;
    type: string;
    category: string;
    account: string;
    status: string;
    to_account?: string;
    paid_by?: string;
    created_at: Date;
    updated_at: Date;
    transaction_balance?: number;
}

const PAGE_SIZE = 20;

// --- MAIN DASHBOARD COMPONENT ---
const Dashboard = () => {
    const [transactions, setTransactions] = useState<Transaction[]>([]);
    const [allAccounts, setAllAccounts] = useState<Account[]>([]);
    const [loading, setLoading] = useState(true);
    const [hasMore, setHasMore] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [reloads, setReloads] = useState(0);
    const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);
    const nextPage = useRef(1);
    const latestRequest = useRef(0);
    const listEnd = useRef<HTMLDivElement>(null);

    // --- FILTER STATE ---
    const [filters, setFilters] = useState({
        searchTerm: '',
        dateFrom: '',
        dateTo: '',
        type: [] as string[],
        categories: [] as string[],
        accounts: [] as string[],
        to_account: [] as string[],
        minAmount: '',
        maxAmount: '',
    });
    // Local state for search input
    const [searchInput, setSearchInput] = useState('');
    const [debouncedSearchInput] = useDebounce(searchInput, 500);

    const fetchAccounts = async () => {
        try {
            const accountsData = await apiService.getAccounts();
            setAllAccounts(accountsData);
        } catch (error) {
            console.error('Error fetching accounts:', error);
        }
    };

    const fetchTransactions = useCallback(async (reset = false) => {
        const request = ++latestRequest.current;
        if (reset) nextPage.current = 1;
        setLoading(true);
        setLoadFailed(false);
        try {
            const params: Record<string, string | number | string[] | undefined> = {
                page: nextPage.current,
                limit: PAGE_SIZE,
            };
            if (filters.searchTerm) params.searchTerm = filters.searchTerm;
            if (filters.dateFrom) params.dateFrom = filters.dateFrom;
            if (filters.dateTo) params.dateTo = filters.dateTo;
            if (filters.type && filters.type.length > 0) params.type = filters.type;
            if (filters.categories && filters.categories.length > 0) params.categories = filters.categories;
            // If only 'debt_incurred' is selected, use to_account, else use accounts
            if (
                filters.type.length === 1 && filters.type[0] === 'transferred'
            ) {
                if (filters.to_account && filters.to_account.length > 0) params.to_account = filters.to_account;
            } else {
                if (filters.accounts && filters.accounts.length > 0) params.accounts = filters.accounts;
            }
            if (filters.minAmount) params.minAmount = Number(filters.minAmount);
            if (filters.maxAmount) params.maxAmount = Number(filters.maxAmount);

            const newTransactions = await apiService.getTransactionsFilter(params);

            // A newer request (changed filters) replaced this one
            if (request !== latestRequest.current) return;

            // Entries added meanwhile push older ones onto the next page, so skip rows already shown
            setTransactions(prev => reset ? newTransactions :
                [...prev, ...newTransactions.filter(t => !prev.some(shown => shown.id === t.id))]);
            setHasMore(newTransactions.length === PAGE_SIZE);
            nextPage.current += 1;

        } catch (error) {
            console.error('Error fetching transactions:', error);
            if (request !== latestRequest.current) return;
            setLoadFailed(true);
            if (reset) setTransactions([]);     // these rows belong to the previous filters
        } finally {
            if (request === latestRequest.current) setLoading(false);
        }
    }, [filters]);

    useEffect(() => {
        fetchAccounts();
    }, []);

    useEffect(() => {
        fetchTransactions(true);
    }, [fetchTransactions, reloads]);

    // Update filters.searchTerm only after debounce
    useEffect(() => {
        setFilters(prev => ({ ...prev, searchTerm: debouncedSearchInput }));
    }, [debouncedSearchInput]);

    // Load the next page when the end of the list comes into view
    useEffect(() => {
        if (loading || loadFailed || !hasMore || !listEnd.current) return;
        const observer = new IntersectionObserver(entries => {
            if (entries[0].isIntersecting) fetchTransactions();
        });
        observer.observe(listEnd.current);
        return () => observer.disconnect();
    }, [loading, loadFailed, hasMore, fetchTransactions]);

    const handleFilterChange = React.useCallback((filterName: string, value: string | string[]) => {
        if (filterName === 'searchTerm') {
            setSearchInput(value as string);
        } else {
            setFilters(prev => {
                const newFilters = { ...prev, [filterName]: value };
                // Clear selected accounts/to_account when type changes
                if (filterName === 'type') {
                    newFilters.accounts = [];
                    newFilters.to_account = [];
                }
                return newFilters;
            });
        }
    }, []);

    const resetFilters = () => {
        setFilters({
            searchTerm: '',
            dateFrom: '',
            dateTo: '',
            type: [],
            categories: [],
            accounts: [],
            to_account: [],
            minAmount: '',
            maxAmount: '',
        });
        setSearchInput('');
    };

    // Memoized filtered accounts based on selected transaction type
    const getFilteredAccounts = React.useCallback(() => {
        if (!filters.type || filters.type.length === 0) {
            // If no type selected, show all accounts
            return allAccounts;
        }
        const hasPersonalTypes = filters.type.some(type =>
            ['debit', 'credit', 'self_transferred'].includes(type)
        );
        const hasFriendTypes = filters.type.some(type =>
            ['transferred', 'debt_incurred'].includes(type)
        );
        if (hasPersonalTypes && hasFriendTypes) {
            // If both personal and friend type are selected, show all accounts
            return allAccounts;
        } else if (hasPersonalTypes) {
            // Only personal type selected - show only personal accounts
            return allAccounts.filter(account => account.type === 'personal');
        } else if (hasFriendTypes) {
            // Only friend type selected - show only friend accounts
            return allAccounts.filter(account => account.type === 'friend');
        }
        return allAccounts;
    }, [filters.type, allAccounts]);

    // Memoized categories
    const allCategories = React.useMemo(() => [
        "Food", "Transport", "Entertainment", "Shopping", "Bills", "Income", "Other", "Lend", "Borrow"
    ], []);

    // Check if any filters are active
    const hasActiveFilters = filters.searchTerm || filters.dateFrom || filters.dateTo || filters.type.length > 0 || 
                           filters.categories.length > 0 || filters.accounts.length > 0 || filters.to_account.length > 0 ||
                           filters.minAmount || filters.maxAmount;

    const FilterSidebar = React.useMemo(() => {
        // Show 'To Account' filter if only 'debt_incurred' is selected, else show 'Accounts' filter
        const showToAccount = filters.type.length === 1 && filters.type[0] === 'transferred';
        return (
            <div className="space-y-6">
                {/* Search Filter */}
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Search</label>
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                            type="text"
                            placeholder="Description, place..."
                            maxLength={200}
                            value={searchInput}
                            onChange={e => handleFilterChange('searchTerm', e.target.value)}
                            className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                    </div>
                </div>

                {/* Date Range Filter */}
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Date Range</label>
                    <div className="space-y-2">
                        <input 
                            type="date" 
                            value={filters.dateFrom} 
                            onChange={e => handleFilterChange('dateFrom', e.target.value)} 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" 
                        />
                        <input 
                            type="date" 
                            value={filters.dateTo} 
                            onChange={e => handleFilterChange('dateTo', e.target.value)} 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" 
                        />
                    </div>
                </div>

                {/* Type Filter (Multi-select) */}
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type</label>
                    <MultiSelectDropdown
                        options={['debit', 'credit', 'self_transferred', 'transferred', 'debt_incurred']}
                        selected={filters.type}
                        onChange={selected => handleFilterChange('type', selected)}
                        placeholder="Select Types"
                    />
                </div>

                {/* To Account or Account Filter */}
                {showToAccount ? (
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">To Account</label>
                        <SearchableMultiSelectDropdown
                            options={allAccounts.filter(a => a.type === 'friend').map(a => a.name)}
                            selected={filters.to_account}
                            onChange={selected => handleFilterChange('to_account', selected)}
                            placeholder="Select To Account"
                        />
                    </div>
                ) : (
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Accounts</label>
                        <SearchableMultiSelectDropdown
                            options={getFilteredAccounts().map(a => a.name)}
                            selected={filters.accounts}
                            onChange={selected => handleFilterChange('accounts', selected)}
                            placeholder="Select Accounts"
                        />
                    </div>
                )}

                {/* Category Filter (Multi-select) */}
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Categories</label>
                    <MultiSelectDropdown
                        options={allCategories}
                        selected={filters.categories}
                        onChange={selected => handleFilterChange('categories', selected)}
                        placeholder="Select Categories"
                    />
                </div>
                
                {/* Amount Range Filter */}
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Amount Range</label>
                    <div className="flex gap-2">
                        <input 
                            type="number" 
                            placeholder="Min" 
                            value={filters.minAmount} 
                            onChange={e => handleFilterChange('minAmount', e.target.value)} 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" 
                        />
                        <input 
                            type="number" 
                            placeholder="Max" 
                            value={filters.maxAmount} 
                            onChange={e => handleFilterChange('maxAmount', e.target.value)} 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" 
                        />
                    </div>
                </div>
                
                <button 
                    onClick={resetFilters} 
                    className="w-full py-2 text-gray-600 dark:text-gray-200 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-900 transition-colors"
                >
                    Reset Filters
                </button>
            </div>
        );
    }, [searchInput, filters, handleFilterChange, getFilteredAccounts, allCategories, allAccounts]);

    // Handler for deleting the latest transaction
    const handleDeleteLatest = async () => {
    if (!window.confirm('Are you sure you want to delete the latest transaction?')) return;

    try {
        await apiService.deleteLatestTransaction();
        setReloads(n => n + 1);               // refresh the list with the filters set by now
    } catch (error: unknown) {               // ① don’t use any
        const message =
        error instanceof Error               // ② narrow to Error
            ? error.message
            : 'Failed to delete transaction';
        alert(message);
    }
    };


    return (
      <div>
          <Navbar />
        <div className="min-h-screen bg-gray-50 dark:bg-black flex flex-col lg:flex-row">
            {/* --- DESKTOP FILTERS SIDEBAR --- */}
            <aside className="hidden lg:block w-72 bg-white dark:bg-black p-6 border-r border-gray-200 dark:border-gray-800">
                <h2 className="text-xl font-semibold mb-6 text-gray-900 dark:text-white">Filters</h2>
                {FilterSidebar}
            </aside>

            {/* --- MOBILE FILTERS OVERLAY --- */}
            {isMobileFiltersOpen && (
                <div className="fixed inset-0 bg-black bg-opacity-50 z-50 lg:hidden">
                    <div className="fixed left-0 top-0 bottom-0 w-80 bg-white dark:bg-black p-6 overflow-y-auto">
                        <div className="flex items-center justify-between mb-6">
                            <h2 className="text-xl font-semibold text-gray-900 dark:text-white">Filters</h2>
                            <button 
                                onClick={() => setIsMobileFiltersOpen(false)}
                                className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
                            >
                                <X size={20} />
                            </button>
                        </div>
                        {FilterSidebar}
                    </div>
                </div>
            )}

            {/* --- MAIN CONTENT --- */}
            <main className="flex-1 p-4 lg:p-8">
                <div className="max-w-7xl mx-auto">
                    {/* --- DELETE LATEST TRANSACTION BUTTON --- */}
                    <div className="flex justify-end mb-4">
                        <button
                            onClick={handleDeleteLatest}
                            className="flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-800 transition-colors shadow"
                        >
                            Delete Latest Transaction
                        </button>
                    </div>
                    {/* --- MOBILE HEADER WITH FILTER BUTTON --- */}
                    <div className="flex items-center justify-between mb-6 lg:hidden">
                        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Transactions</h1>
                        <button 
                            onClick={() => setIsMobileFiltersOpen(true)}
                            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 dark:bg-blue-700 dark:hover:bg-blue-800 transition-colors"
                        >
                            <Filter size={18} />
                            Filters
                            {hasActiveFilters && (
                                <span className="bg-red-500 text-white text-xs rounded-full px-2 py-1 min-w-[20px] text-center">
                                    !
                                </span>
                            )}
                        </button>
                    </div>

                    {/* --- TRANSACTIONS TABLE --- */}
                    <div className="bg-white dark:bg-black rounded-lg shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
                        {/* Desktop Table */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left">
                                <thead className="border-b border-gray-200 dark:border-gray-800">
                                    <tr>
                                        <th className="p-4 font-semibold whitespace-nowrap text-gray-900 dark:text-white">Date</th>
                                        <th className="p-4 font-semibold text-gray-900 dark:text-white">Place/Description</th>
                                        <th className="p-4 font-semibold whitespace-nowrap text-gray-900 dark:text-white">Category</th>
                                        <th className="p-4 font-semibold whitespace-nowrap text-gray-900 dark:text-white">Account</th>
                                        <th className="p-4 font-semibold text-right whitespace-nowrap text-gray-900 dark:text-white">Amount</th>
                                        {/* No separate balance column */}
                                    </tr>
                                </thead>
                                <tbody>
                                    {transactions.map(transaction => {
                                        return (
                                            <tr key={transaction.id} className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-900">
                                                <td className="p-4 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">{new Date(transaction.date).toLocaleDateString()}</td>
                                                <td className="p-4 min-w-0">
                                                    <div className="font-medium text-gray-800 dark:text-white truncate">{transaction.place}</div>
                                                    <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{transaction.description}</div>
                                                </td>
                                                <td className="p-4 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">{transaction.category}</td>
                                                <td className="p-4 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">{transaction.account}</td>
                                                <td className={`p-4 font-semibold text-right whitespace-nowrap ${
                                                    transaction.type === 'transferred' ? 'text-orange-600 dark:text-orange-400' :
                                                    transaction.type === 'debt_incurred' ? 'text-purple-600 dark:text-purple-400' :
                                                    transaction.type === 'self_transferred' ? 'text-blue-600 dark:text-blue-400' :
                                                    transaction.type === 'credit' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'
                                                  }`}>
                                                    <div>
                                                        {transaction.type === 'credit' ? '+ ' : 
                                                          transaction.type === 'transferred' ? '↗ ' : 
                                                          transaction.type === 'self_transferred' ? '↔ ' : 
                                                          transaction.type === 'debt_incurred' ? '↙ ' : '- '}{money(transaction.amount)}
                                                    </div>
                                                    <div className="text-xs text-gray-500 dark:text-gray-400 font-normal mt-1">
                                                        Bal: {money(transaction.transaction_balance)}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card Layout */}
                        <div className="md:hidden">
                            {transactions.map(transaction => {
                                return (
                                    <div 
                                        key={transaction.id} 
                                        className="border-b border-gray-100 dark:border-gray-800 p-4 space-y-3 bg-white dark:bg-black"
                                    >
                                        <div className="flex justify-between items-start">
                                            <div className="flex-1 min-w-0">
                                                <div className="font-medium text-gray-800 dark:text-white truncate">{transaction.place}</div>
                                                <div className="text-sm text-gray-500 dark:text-gray-400 truncate">{transaction.description}</div>
                                            </div>
                                            <div className={`font-semibold text-right ml-4 ${transaction.type === 'credit' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                                                <div>
                                                    {transaction.type === 'credit' ? '+' : '-'}{money(transaction.amount)}
                                                </div>
                                                <div className="text-xs text-gray-500 dark:text-gray-400 font-normal mt-1">Bal: {money(transaction.transaction_balance)}</div>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap gap-2 text-sm text-gray-600 dark:text-gray-300">
                                            <span className="bg-gray-100 dark:bg-gray-900 px-2 py-1 rounded">{new Date(transaction.date).toLocaleDateString()}</span>
                                            <span className="bg-gray-100 dark:bg-gray-900 px-2 py-1 rounded">{transaction.category}</span>
                                            <span className="bg-gray-100 dark:bg-gray-900 px-2 py-1 rounded">{transaction.account}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* One marker below both layouts: only one of them is visible at a time */}
                        <div ref={listEnd} className="h-px" />

                        {loading && <div className="text-center p-4">Loading more...</div>}
                        {loadFailed && (
                            <div role="alert" className="text-center p-4 text-red-600 dark:text-red-400">
                                Could not load transactions.{' '}
                                <button onClick={() => fetchTransactions()} className="underline font-medium">Retry</button>
                            </div>
                        )}
                        {!loading && !loadFailed && transactions.length === 0 && (
                            <div className="text-center p-10 text-gray-500 dark:text-gray-400">
                                <div className="text-lg mb-2">No transactions found</div>
                                <div className="text-sm">Try adjusting your filters</div>
                            </div>
                        )}
                    </div>
                </div>
            </main>
        </div>
        </div>
    );
};

// --- HELPER COMPONENT: MultiSelectDropdown ---
const MultiSelectDropdown = ({ options, selected, onChange, placeholder }: { options: string[], selected: string[], onChange: (selected: string[]) => void, placeholder: string }) => {
    const [isOpen, setIsOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (ref.current && !ref.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [ref]);

    const toggleOption = (option: string) => {
        const newSelected = selected.includes(option)
            ? selected.filter(item => item !== option)
            : [...selected, option];
        onChange(newSelected);
    };

    return (
        <div className="relative" ref={ref}>
            <button 
                onClick={() => setIsOpen(!isOpen)} 
                className="w-full flex justify-between items-center px-3 py-2 border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-left"
            >
                <span className="text-gray-700 truncate">{selected.length > 0 ? `${selected.length} selected` : placeholder}</span>
                <ChevronDown size={18} className={`text-gray-500 transition-transform flex-shrink-0 ml-2 ${isOpen ? 'rotate-180' : ''}`} />
            </button>
            {isOpen && (
                <div className="absolute z-20 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                    {options.map(option => (
                        <div key={option} className="flex items-center p-2 hover:bg-gray-100 cursor-pointer" onClick={() => toggleOption(option)}>
                            <input 
                                type="checkbox" 
                                readOnly 
                                checked={selected.includes(option)} 
                                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 flex-shrink-0" 
                            />
                            <label className="ml-3 text-sm text-gray-700 truncate">{option}</label>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// --- NEW HELPER COMPONENT: SearchableMultiSelectDropdown ---
const SearchableMultiSelectDropdown = ({ options, selected, onChange, placeholder }: { options: string[], selected: string[], onChange: (selected: string[]) => void, placeholder: string }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (ref.current && !ref.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [ref]);

    const toggleOption = (option: string) => {
        const newSelected = selected.includes(option)
            ? selected.filter(item => item !== option)
            : [...selected, option];
        onChange(newSelected);
    };

    // Filter options based on search term
    const filteredOptions = options.filter(option =>
        option.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
        <div className="relative" ref={ref}>
            <button 
                onClick={() => setIsOpen(!isOpen)} 
                className="w-full flex justify-between items-center px-3 py-2 border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-left"
            >
                <span className="text-gray-700 truncate">{selected.length > 0 ? `${selected.length} selected` : placeholder}</span>
                <ChevronDown size={18} className={`text-gray-500 transition-transform flex-shrink-0 ml-2 ${isOpen ? 'rotate-180' : ''}`} />
            </button>
            {isOpen && (
                <div className="absolute z-20 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-hidden">
                    {/* Search Input */}
                    <div className="p-2 border-b border-gray-200">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                            <input
                                type="text"
                                placeholder="Search accounts..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                                onClick={(e) => e.stopPropagation()}
                            />
                        </div>
                    </div>
                    
                    {/* Options List */}
                    <div className="max-h-48 overflow-y-auto">
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map(option => (
                                <div key={option} className="flex items-center p-2 hover:bg-gray-100 cursor-pointer" onClick={() => toggleOption(option)}>
                                    <input 
                                        type="checkbox" 
                                        readOnly 
                                        checked={selected.includes(option)} 
                                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 flex-shrink-0" 
                                    />
                                    <label className="ml-3 text-sm text-gray-700 truncate">{option}</label>
                                </div>
                            ))
                        ) : (
                            <div className="p-3 text-sm text-gray-500 text-center">
                                No accounts found
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Dashboard;